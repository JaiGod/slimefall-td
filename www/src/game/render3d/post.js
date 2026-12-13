/**
 * render3d/post.js — optional post-processing chain.
 * createPost(ctx) returns { render(dt), setSize(cssW, cssH, dpr), dispose() } or null
 * to draw straight to the canvas.
 */
export function createPost(/* ctx */) { return null; }
