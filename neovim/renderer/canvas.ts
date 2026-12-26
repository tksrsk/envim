import type { ISetting } from "envim/shared/common/setting";
import { ICell, IScroll } from "envim/shared/common/types/neovim";

import { Highlights } from "envim/neovim/renderer/highlight";

import type { Renderer, Snapshot } from "envim/neovim/renderer/drawing/base";
import { Context2D } from "envim/neovim/renderer/drawing/context2d";
import { WebGL2 } from "envim/neovim/renderer/drawing/webgl";

export class Canvas {
  private processing = false;
  private frame?: number;
  private renderers: { [k: string]: Renderer } = {};
  private snapshots: { [k: string]: Snapshot } = {};

  constructor(private highlights: Highlights) {}

  create(id: number, canvas: HTMLCanvasElement, lighten: boolean, font: ISetting["font"]) {
    const gl = canvas.getContext("webgl2", { antialias: false, depth: false });
    if (gl) {
      const webgl = WebGL2.create(canvas, gl, lighten, this.highlights, font);
      if (webgl) this.renderers[id] = webgl;
    } else {
      const context = canvas.getContext("2d");
      if (context) this.renderers[id] = new Context2D(context, lighten, this.highlights, font);
    }
    const snapshot = this.snapshots[id];
    if (snapshot) this.renderers[id]?.restore?.(snapshot);
    delete this.snapshots[id];
    this.render();
  }

  update(id: number, lighten: boolean) {
    this.renderers[id]?.update(lighten);
    this.render();
  }

  delete(id: number) {
    const snapshot = this.renderers[id]?.snapshot?.();
    if (snapshot) this.snapshots[id] = snapshot;
    this.renderers[id]?.dispose?.();
    delete this.renderers[id];
    if (!Object.keys(this.renderers).length) {
      if (this.frame !== undefined) cancelAnimationFrame(this.frame);
      this.frame = undefined;
    } else {
      this.render();
    }
  }

  forget(id: number) {
    delete this.snapshots[id];
  }

  clear(id: number) {
    this.renderers[id]?.clear();
    this.render();
  }

  push(id: number, cells: ICell[], scroll: IScroll | undefined) {
    this.renderers[id]?.push(cells, scroll);
    this.render();
  }

  link(id: number, row: number, col: number) {
    return this.renderers[id]?.link(row, col);
  }

  private render = (time = performance.now()) => {
    if (this.processing) return;

    this.processing = true;
    let animating = false;
    try {
      for (const renderer of Object.values(this.renderers)) {
        if (renderer.render(time)) animating = true;
      }
    } finally {
      this.processing = false;
    }

    if (animating && this.frame === undefined) {
      this.frame = requestAnimationFrame(time => {
        this.frame = undefined;
        this.render(time);
      });
    }
  };
}
