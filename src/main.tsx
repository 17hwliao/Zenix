import {registerBundledFonts} from './features/themes/bundledFonts';
import {restoreCustomFont} from './features/themes/customFont';
import './application';
registerBundledFonts();
void restoreCustomFont();
