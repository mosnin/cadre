/**
 * Static and Astro pages: the spec's first-load call, verbatim. Import once
 * from the page's client script. After a page transition swaps content, call
 * textReveal06(newPage) on the new container (see page-transition/README.md).
 */
import { textReveal06 } from "./textReveal06";

document.addEventListener("DOMContentLoaded", () => {
  textReveal06();
});
