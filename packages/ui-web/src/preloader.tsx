/** The once-per-sign-in preloader (Admetos motion kit), with its one-shot flag. */
import "./preloader/preloader.css";

export { clearPreloaderFlag, consumePreloaderFlag, setPreloaderFlag } from "./preloader/flag";
export {
  PostSignInPreloader,
  type PostSignInPreloaderProps,
} from "./preloader/PostSignInPreloader";
