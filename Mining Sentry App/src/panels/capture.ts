// The picture of the 3D view for SNAPSHOT.

/** The 3D view's canvas as a base64 PNG data URL, or null when the view is not open. */
export async function captureView3D(): Promise<string | null> {
  const canvas = document.querySelector<HTMLCanvasElement>("canvas[data-snapshot]");
  return canvas ? canvas.toDataURL("image/png") : null;
}
