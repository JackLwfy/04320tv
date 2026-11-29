'use client';

import { createContext, useContext } from 'react';

// 首屏不渲染依赖个人偏好的内容，等本地设置与站点默认值均恢复后再展示。
export const SettingsReadyContext = createContext(false);
export const useSettingsReady = () => useContext(SettingsReadyContext);
