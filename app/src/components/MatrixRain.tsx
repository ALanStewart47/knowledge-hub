import { useEffect, useRef } from "react";

/**
 * 赛博雨幕背景：Matrix 风格字符雨。
 * 绿色、极低透明度、缓慢飘落，纯装饰层，pointer-events 关闭。
 * 性能：仅在非活动标签页停止 RAF；resize 时重建列。
 */
export default function MatrixRain() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    // 每列是一串随机长度的二进制串（0/1 随机排布）
    const FONT_SIZE = 16;
    const SPEED = 0.4; // 下落速度（帧间移动比例）
    const OPACITY = 0.22; // 整体透明度

    function randomStream(minLen = 6, maxLen = 22): string {
      const len = minLen + Math.floor(Math.random() * (maxLen - minLen + 1));
      let s = "";
      for (let i = 0; i < len; i++) s += Math.random() > 0.5 ? "1" : "0";
      return s;
    }

    let width = 0;
    let height = 0;
    let columns = 0;
    let drops: number[] = [];
    let speeds: number[] = [];
    let streams: string[] = [];
    let raf = 0;
    let last = 0;

    function resize() {
      if (!canvas || !ctx) return;
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = width;
      canvas.height = height;
      columns = Math.floor(width / FONT_SIZE);
      drops = Array.from({ length: columns }, () =>
        Math.floor((Math.random() * height) / FONT_SIZE),
      );
      speeds = Array.from(
        { length: columns },
        () => SPEED * (0.5 + Math.random() * 0.8),
      );
      streams = Array.from({ length: columns }, () => randomStream());
    }

    function draw(now: number) {
      raf = requestAnimationFrame(draw);
      // 限帧 ~30fps
      if (now - last < 33) return;
      last = now;
      if (!ctx) return;

      // 拖尾：半透明黑色覆盖
      ctx.fillStyle = "rgba(5, 8, 6, 0.12)";
      ctx.fillRect(0, 0, width, height);

      ctx.font = `${FONT_SIZE}px monospace`;

      for (let i = 0; i < columns; i++) {
        const x = i * FONT_SIZE;
        const y = drops[i] * FONT_SIZE;
        const stream = streams[i];

        // 从流中取当前字符（循环），并偶发翻转 0/1 制造流动感
        const idx =
          ((Math.floor(drops[i]) % stream.length) + stream.length) %
          stream.length;
        let char = stream[idx];
        if (Math.random() > 0.92) char = char === "1" ? "0" : "1";

        // 头部亮绿，尾部暗绿
        const isHead = Math.random() > 0.975;
        ctx.fillStyle = isHead
          ? `rgba(160, 255, 195, ${OPACITY * 2.2})`
          : `rgba(0, 235, 125, ${OPACITY})`;

        ctx.fillText(char, x, y);

        // 落出屏幕后重置到顶部，并换一串新的随机二进制
        if (y > height && Math.random() > 0.975) {
          drops[i] = 0;
          streams[i] = randomStream();
        }
        drops[i] += speeds[i];
      }
    }

    resize();
    raf = requestAnimationFrame(draw);

    const onResize = () => resize();
    const onVisibility = () => {
      if (document.hidden) {
        cancelAnimationFrame(raf);
      } else {
        last = 0;
        raf = requestAnimationFrame(draw);
      }
    };

    window.addEventListener("resize", onResize);
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      className="pointer-events-none fixed inset-0 z-0"
      style={{ opacity: 0.9 }}
    />
  );
}
