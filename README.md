# 有剧 · 视觉大片工坊（Promo Studio）

集成了 **6 套主流高设计感宣传片风格**、**固化提示词库（Prompt Vault）**、**实时 60fps 交互式预览播放器**、**拖拽素材绑定**、**合规敏感词扫描** 与 **服务端无头浏览器 + FFmpeg 高清 MP4 渲染** 的独立宣传片工作台。

## 6 套复现风格

1. **`apple-keynote`（苹果发布会 · 极简黑白 · 128 BPM）**：纯黑/纯白高反差频闪、雕塑级大字、Screen Studio 光标微距缩放、卡片全屏展开转场。
2. **`linear-obsidian`（Linear / Vercel · 深空精密玻璃 · 122 BPM）**：深空坐标网格、旋转流光边框（Border Beam）、等宽 HUD 指示器、3D 轨道推镜。
3. **`swiss-kinetic`（瑞士国际主义 · 平面快闪 · 132 BPM）**：米白纸感 × 国际朱红 × 炭黑、严格网格线与编号索引、高对比硬边海报框。
4. **`framer-aurora`（Framer / Raycast · 液态极光 3D · 126 BPM）**：Canvas 实时流动极光、磨砂玻璃卡片、三卡碰撞冲击波合一片段。
5. **`cinema-teaser`（电影级预告 · 宽银幕光影 · 104 BPM）**：电影遮幅黑边、典雅宋体、缓慢聚光灯扫光与宽银幕推镜。
6. **`jitter-pop`（Jitter / 社媒高能 · 撞色卡点 · 136 BPM）**：电光蓝 × 纯白 × 明黄高饱和撞色、倾斜动势与超快节拍弹出。

## 本地启动

```bash
cd promo-studio
pip install fastapi uvicorn python-multipart playwright pillow numpy scipy httpx
playwright install chromium
uvicorn server:app --host 127.0.0.1 --port 18498
```

打开 `http://127.0.0.1:18498/` 即可使用。
