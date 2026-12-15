import './style.css';
import { RetroStudio } from './retro-studio/index.js';

const container = document.querySelector('#app');
const studio = new RetroStudio(container, {
  assetBasePath: '/retro-studio',
});

// --- 临时测试代码：按空格键切换屏幕图片 ---
const testImages = [
  '/dev-test/screen_1.jpg', // 换成你 public 目录下实际存在的图片路径
  '/dev-test/screen_2.jpg',
];
let currentIndex = 0;

// 设置初始图片
studio.world.setScreenImage(testImages[currentIndex]);

window.addEventListener('keydown', (e) => {
  if (e.code === 'Space') {
    currentIndex = (currentIndex + 1) % testImages.length;
    studio.world.setScreenImage(testImages[currentIndex]);
  }
});

// 摄像机动画测试
window.addEventListener("keydown", (e) => {
    if (e.key === "1") studio.focusScreen();
    if (e.key === "2") studio.returnToScene();
});