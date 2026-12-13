cmake_minimum_required(VERSION 3.18)
project(svl_pgs LANGUAGES CXX)

add_library(svl-pgs SHARED worker.cpp)
target_compile_features(svl-pgs PRIVATE cxx_std_17)
target_include_directories(svl-pgs PRIVATE "${CMAKE_INSTALL_PREFIX}/include")
target_link_directories(svl-pgs PRIVATE "${CMAKE_INSTALL_PREFIX}/lib")
target_link_libraries(svl-pgs PRIVATE tesseract55 leptonica-1.85.0 libpng16_static
                      tiff jpeg-static zlibstatic ws2_32 user32 gdi32)
install(TARGETS svl-pgs RUNTIME DESTINATION bin)
