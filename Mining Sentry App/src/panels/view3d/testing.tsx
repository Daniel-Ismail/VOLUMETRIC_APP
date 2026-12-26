// Shared set-up of the 3D tests: the scene's objects as the renderer makes them, without WebGL.

import type { ReactNode } from "react";
import { createRoot, extend, type RenderProps } from "@react-three/fiber";
import { act } from "@testing-library/react";
import * as THREE from "three";

// As the canvas of the app does it: every class of three can be an element.
extend(THREE as unknown as Parameters<typeof extend>[0]);

// react-three-fiber still makes a clock that three has marked as outdated; it is its own affair.
THREE.setConsoleFunction((type, message, ...rest) => {
  if (!message.includes("Clock:")) console[type](message, ...rest);
});

/** Stands for the WebGL renderer, which jsdom does not have; it draws nothing. */
const NO_GL = { render() {}, setPixelRatio() {}, setSize() {} } as unknown as RenderProps<HTMLCanvasElement>["gl"];

/** A root for the scene's objects; no frame is ever drawn. */
export function sceneRoot() {
  const root = createRoot(document.createElement("canvas"));
  void root.configure({ gl: NO_GL, frameloop: "never", dpr: 1, size: { width: 800, height: 600, top: 0, left: 0 } });
  return root;
}

/** The objects of `children` in a scene, and the way to draw others in their place. */
export function draw(children: ReactNode): { scene: THREE.Scene; render(next: ReactNode): void } {
  const root = sceneRoot();
  let scene!: THREE.Scene;
  function render(next: ReactNode) {
    act(() => {
      scene = root.render(next).getState().scene;
    });
  }
  render(children);
  return { scene, render };
}
