# HIÊN · Coastal Villas: "cuộn để bước vào nhà"

Concept landing page cho một villa nghỉ dưỡng **hư cấu** (HIÊN), do Web Atelier làm. Từ flycam lúc hoàng hôn, mỗi lần cuộn camera đi xuyên một khung cửa vào cảnh sau (lối vào → phòng khách → hồ bơi → phòng ngủ), có thị sai theo độ sâu (WebGL, depth map từ Depth Anything V2). Nút Sáng/Hoàng hôn ở hero. Ảnh tạo bằng AI (Codex image generation). Không bán gì.

- `site/`: trang tĩnh (GSAP + ScrollTrigger, Lenis, font OFL, đặt trong `site/vendor` và `site/fonts`), phục vụ bằng nginx (`Dockerfile`, `nginx.conf`, `/healthz`).
- Live: https://hien.yan.io.vn (noindex).
- Nguồn để sửa: `video-plans/web-atelier/studio/projects/hien-villa/site`, copy sang đây trước mỗi lần deploy.
