#!/usr/bin/env bash
set -euo pipefail
work=${WASM_TORCH_WORK:?}
jobs=${JOBS:-6}
tools_dir=$(cd "$(dirname "$0")" && pwd)
checkout() {
    local dir=$1 url=$2 revision=$3
    if [[ ! -d "$dir/.git" ]]; then
        git init "$dir"
        git -C "$dir" fetch --depth 1 "$url" "$revision"
        git -C "$dir" checkout --detach FETCH_HEAD
    fi
    [[ $(git -C "$dir" rev-parse HEAD) == "$revision" ]]
}
checkout "$work/opencv" https://github.com/opencv/opencv.git 0654a42e19215ef25b1d367d822f3c630447e7c7
host="$work/host/python"
if [[ -x "$host.exe" ]]; then host="$host.exe"; fi
opencv_options=(
    -DBUILD_LIST=core,imgproc,imgcodecs,videoio,video,highgui,photo,objdetect,calib3d,features2d,flann,python_bindings_generator
    -DBUILD_opencv_python_bindings_generator=ON -DOPENCV_SKIP_PYTHON_LOADER=ON "-DPYTHON_DEFAULT_EXECUTABLE=$host"
    -DCV_ENABLE_INTRINSICS=OFF -DCV_DISABLE_OPTIMIZATION=ON -DCPU_BASELINE= -DCPU_DISPATCH=
    -DBUILD_TESTS=OFF -DBUILD_PERF_TESTS=OFF -DBUILD_EXAMPLES=OFF -DBUILD_opencv_apps=OFF
)
if [[ ${1:-} == --bindings-only ]]; then
    emcmake cmake -S "$work/opencv" -B "$work/opencv-bindings" -G Ninja "${opencv_options[@]}" \
        -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DWITH_FFMPEG=OFF -DWITH_IPP=OFF -DWITH_ITT=OFF
    cmake --build "$work/opencv-bindings" --target gen_opencv_python_source -j"$jobs"
    exit
fi
checkout "$work/zlib" https://github.com/mooch443/zlib.git ada89ade5840832be23854ef66e2c652da9c44a8
checkout "$work/libpng" https://github.com/pnggroup/libpng.git cd952f49f95bb27154ae77dbb103032d95f6e580
bash "$tools_dir/build-codecs.sh"
prefix="$work/install/vision"
common=(-G Ninja -DCMAKE_BUILD_TYPE=Release "-DCMAKE_INSTALL_PREFIX=$prefix"
    -DCMAKE_POLICY_VERSION_MINIMUM=3.5 -DBUILD_SHARED_LIBS=OFF -DCMAKE_POSITION_INDEPENDENT_CODE=ON
    "-DCMAKE_C_FLAGS=-pthread -fexceptions" "-DCMAKE_CXX_FLAGS=-pthread -fexceptions")
for lib in zlib libpng; do
    emcmake cmake -S "$work/$lib" -B "$work/$lib-build" "${common[@]}" \
        -DPNG_SHARED=OFF -DPNG_TESTS=OFF "-DZLIB_LIBRARY=$prefix/lib/libz.a" "-DZLIB_INCLUDE_DIR=$prefix/include"
    cmake --build "$work/$lib-build" --target install -j"$jobs"
done
export PKG_CONFIG_LIBDIR="$work/codecs/install/lib/pkgconfig" EM_PKG_CONFIG_PATH="$work/codecs/install/lib/pkgconfig" PKG_CONFIG_PATH=
emcmake cmake -S "$work/opencv" -B "$work/opencv-build" "${common[@]}" "${opencv_options[@]}" \
    -U__pkg_config_checked_FFMPEG -DPKG_CONFIG_USE_CMAKE_PREFIX_PATH=OFF \
    -DWITH_FFMPEG=ON -DOPENCV_FFMPEG_ENABLE_LIBAVDEVICE=OFF -DOPENCV_FFMPEG_SKIP_BUILD_CHECK=ON \
    -DWITH_OPENEXR=OFF -DWITH_TIFF=OFF -DWITH_OPENJPEG=OFF -DWITH_JASPER=OFF -DWITH_IPP=OFF \
    -DWITH_ITT=OFF -DWITH_OPENCL=OFF -DWITH_PNG=ON -DBUILD_PNG=OFF -DBUILD_JPEG=ON -DBUILD_WEBP=ON \
    "-DZLIB_INCLUDE_DIR=$prefix/include" "-DZLIB_LIBRARY=$prefix/lib/libz.a" \
    "-DPNG_PNG_INCLUDE_DIR=$prefix/include" "-DPNG_LIBRARY=$prefix/lib/libpng16.a"
cmake --build "$work/opencv-build" --target gen_opencv_python_source install -j"$jobs"
