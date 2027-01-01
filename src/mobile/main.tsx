import React from 'react';
import { createRoot } from 'react-dom/client';
import MobileApp from './MobileApp';
import UpdateNotice from '../ui/UpdateNotice';
import { startAutomaticUpdates } from '../core/updates';
import MobileFeatureHost from '../features/MobileFeatureHost';
import {registerBundledFonts} from '../features/themes/bundledFonts';
import {restoreCustomFont} from '../features/themes/customFont';
startAutomaticUpdates();
registerBundledFonts();
void restoreCustomFont();

createRoot(document.getElementById('root')!).render(<React.StrictMode><MobileApp /><UpdateNotice /><MobileFeatureHost/></React.StrictMode>);
