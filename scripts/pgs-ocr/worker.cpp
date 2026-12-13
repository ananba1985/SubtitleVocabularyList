#include <memory>
#include <tesseract/baseapi.h>

// Keep the model and its last result on the owning worker. Neither C++ objects
// nor buffers allocated by this static CRT are freed by the Rust host.
struct Worker {
    tesseract::TessBaseAPI api;
    std::unique_ptr<tesseract::TessBaseAPI> fast;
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

extern "C" __declspec(dllexport) Worker *pgs_create_batch(const char *data) noexcept {
    Worker *worker = pgs_create(data);
    if (!worker) return nullptr;
    try {
        auto fast = std::make_unique<tesseract::TessBaseAPI>();
        if (fast->Init(data, "eng_fast", tesseract::OEM_LSTM_ONLY) == 0)
            worker->fast = std::move(fast);
    } catch (...) {
        // The standard recognizer remains available.
    }
    return worker;
}

extern "C" __declspec(dllexport) const char *pgs_read(
    Worker *worker, const unsigned char *pixels, int width, int height, int lines) noexcept {
    try {
        auto recognize = [&](tesseract::TessBaseAPI &api, bool quick) {
            api.SetPageSegMode(lines == 1 ? tesseract::PSM_SINGLE_LINE : tesseract::PSM_SINGLE_BLOCK);
            api.SetImage(pixels, width, height, 1, width);
            api.SetSourceResolution(300);
            worker->text.reset(api.GetUTF8Text());
            bool reliable = quick && worker->text && api.MeanTextConf() >= 90;
            api.Clear();
            return reliable;
        };
        if (!worker->fast || !recognize(*worker->fast, true))
            recognize(worker->api, false);
        return worker->text.get();
    } catch (...) {
        return nullptr;
    }
}

extern "C" __declspec(dllexport) void pgs_destroy(Worker *worker) noexcept {
    delete worker;
}
