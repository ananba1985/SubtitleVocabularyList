#include <memory>
#include <tesseract/baseapi.h>

// Keep the model and its last result on the owning worker. Neither C++ objects
// nor buffers allocated by this static CRT are freed by the Rust host.
struct Worker {
    tesseract::TessBaseAPI api;
    std::unique_ptr<char[]> text;
};

extern "C" __declspec(dllexport) Worker *pgs_create(const char *data) noexcept {
    try {
        auto worker = std::make_unique<Worker>();
        if (worker->api.Init(data, "eng", tesseract::OEM_LSTM_ONLY) != 0)
            return nullptr;
        return worker.release();
    } catch (...) {
        return nullptr;
    }
}

extern "C" __declspec(dllexport) const char *pgs_read(
    Worker *worker, const unsigned char *pixels, int width, int height, int lines) noexcept {
    try {
        auto &api = worker->api;
        api.SetPageSegMode(lines == 1 ? tesseract::PSM_SINGLE_LINE : tesseract::PSM_SINGLE_BLOCK);
        api.SetImage(pixels, width, height, 1, width);
        api.SetSourceResolution(300);
        worker->text.reset(api.GetUTF8Text());
        api.Clear();
        return worker->text.get();
    } catch (...) {
        return nullptr;
    }
}

extern "C" __declspec(dllexport) void pgs_destroy(Worker *worker) noexcept {
    delete worker;
}
