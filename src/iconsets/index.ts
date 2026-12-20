/**
 * The raster icon sets' pictures as a script of their own
 * (`views/iconsets/index.js`), loaded by the window the first time a
 * note or a picker draws one (mainview/iconsets.ts, shared/iconraster.ts)
 * instead of with the main bundle: 6 MB of base64 most notes never use.
 */
import { RASTER_ART } from "../shared/iconrasterdata";

(globalThis as { __noterRasterArt?: unknown }).__noterRasterArt = RASTER_ART;
