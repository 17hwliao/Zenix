import React from 'react';
import { createRoot } from 'react-dom/client';
import MobileApp from '../../src/mobile/MobileApp';
import MobileFeatureHost from '../../src/features/MobileFeatureHost';

if (!localStorage.getItem('zenix.space.presentation.v2')) {
  localStorage.setItem('zenix.space.presentation.v2', JSON.stringify({ schema: 2, mode: 'sticker', cardScale: 1 }));
}
if (!localStorage.getItem('zenix.mobileLayout.v1')) {
  localStorage.setItem('zenix.mobileLayout.v1', 'classic');
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <MobileApp />
    <MobileFeatureHost />
  </React.StrictMode>,
);
