//! A bounded queue shared by independent Tesseract instances for one import.
//! Only the parser thread consumes results, in PGS presentation order.
use super::{GrayImage, MediaTools, prepare_pgs_image};
use libloading::Library;
use std::{
    ffi::{CStr, CString, c_char, c_void},
    path::Path,
    sync::{Arc, Mutex, mpsc},
    thread,
};

type Read = unsafe extern "C" fn(*mut c_void, *const u8, i32, i32, i32) -> *const c_char;
type Destroy = unsafe extern "C" fn(*mut c_void);

struct Engine {
    handle: *mut c_void,
    read: Read,
    destroy: Destroy,
    _library: Library,
}

impl Engine {
    fn open(path: &Path, data: &Path, batch: bool) -> Option<Self> {
        let data = CString::new(data.to_str()?).ok()?;
        // SAFETY: the absolute path belongs to the packaged runtime. Signatures
        // match scripts/pgs-ocr/worker.cpp. The library outlives the handle.
        unsafe {
            let library = Library::new(path).ok()?;
            type Create = unsafe extern "C" fn(*const c_char) -> *mut c_void;
            let create = if batch {
                library
                    .get::<Create>(b"pgs_create_batch")
                    .or_else(|_| library.get(b"pgs_create"))
            } else {
                library.get::<Create>(b"pgs_create")
            }
            .ok()?;
            let read = *library.get::<Read>(b"pgs_read").ok()?;
            let destroy = *library.get::<Destroy>(b"pgs_destroy").ok()?;
            let handle = create(data.as_ptr());
            if handle.is_null() {
                return None;
            }
            Some(Self {
                handle,
                read,
                destroy,
                _library: library,
            })
        }
    }

    fn recognize(&mut self, image: &GrayImage, lines: i32) -> Option<String> {
        // SAFETY: GrayImage is contiguous with one byte per pixel. Copy the
        // returned string before this thread makes another call on the handle.
        unsafe {
            let text = (self.read)(
                self.handle,
                image.as_ptr(),
                image.width() as i32,
                image.height() as i32,
                lines,
            );
            if text.is_null() {
                return None;
            }
            Some(CStr::from_ptr(text).to_string_lossy().trim().to_owned())
        }
    }
}

impl Drop for Engine {
    fn drop(&mut self) {
        // SAFETY: only this worker owns the handle, and it is still loaded.
        unsafe { (self.destroy)(self.handle) }
    }
}

pub(super) type Reply = Result<String, (GrayImage, i32)>;
struct Job {
    image: GrayImage,
    reply: mpsc::Sender<Reply>,
}

pub(super) struct Pool {
    jobs: Option<mpsc::SyncSender<Job>>,
    workers: Vec<thread::JoinHandle<()>>,
}

impl Pool {
    pub(super) fn start(tools: &MediaTools, batch: bool) -> Option<Self> {
        let data = tools.pgs_tessdata.as_deref()?;
        let mut dll = tools.tesseract.with_file_name("svl-pgs.dll");
        if cfg!(debug_assertions) && !dll.is_absolute() {
            dll = Path::new(env!("CARGO_MANIFEST_DIR"))
                .parent()?
                .join(".tools/release-resources/tesseract/svl-pgs.dll");
        }
        if !dll.is_absolute() || !dll.is_file() || !data.join("eng.traineddata").is_file() {
            return None;
        }
        let batch = batch && data.join("eng_fast.traineddata").is_file();
        let count = thread::available_parallelism().map_or(1, |n| n.get());
        let (jobs, incoming) = mpsc::sync_channel::<Job>(count);
        let incoming = Arc::new(Mutex::new(incoming));
        let mut workers = Vec::new();
        for _ in 0..count {
            let (incoming, dll, data) = (incoming.clone(), dll.clone(), data.to_owned());
            let worker = thread::Builder::new()
                .name("pgs-ocr".into())
                .spawn(move || {
                    let mut engine = Engine::open(&dll, &data, batch);
                    loop {
                        // Release the queue lock before resizing or recognizing.
                        let Ok(job) = incoming.lock().unwrap().recv() else {
                            break;
                        };
                        let (image, lines) = prepare_pgs_image(job.image, batch);
                        let result = engine.as_mut().and_then(|e| e.recognize(&image, lines));
                        let _ = job.reply.send(result.ok_or((image, lines)));
                    }
                });
            if let Ok(worker) = worker {
                workers.push(worker);
            }
        }
        if workers.is_empty() {
            return None;
        }
        Some(Self {
            jobs: Some(jobs),
            workers,
        })
    }

    pub(super) fn capacity(&self) -> usize {
        self.workers.len()
    }

    pub(super) fn submit(&self, image: GrayImage) -> Result<mpsc::Receiver<Reply>, GrayImage> {
        let (reply, receive) = mpsc::channel();
        self.jobs
            .as_ref()
            .unwrap()
            .send(Job { image, reply })
            .map_err(|e| e.0.image)?;
        Ok(receive)
    }
}

impl Drop for Pool {
    fn drop(&mut self) {
        self.jobs.take();
        for worker in self.workers.drain(..) {
            let _ = worker.join();
        }
    }
}
