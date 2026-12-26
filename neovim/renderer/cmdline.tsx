import React from "react";

import { neovimEvents } from "envim/shared/common/events";
import { useEditor } from "envim/neovim/renderer/editorcontext";
import { useNeovimWorkspace } from "envim/neovim/renderer/workspace";

import { trackMenu } from "envim/shared/renderer/menu";

interface States {
  cmdline: { hl: string, c: string }[];
  contents: { hl: string, c: string }[][];
  pos: number;
  prompt: string;
  indent: number;
}

const kinds: { [prompt: string]: { icon: string, label: string, color: string } } = {
  ":": { icon: "", label: "Cmdline", color: "blue" },
  "/": { icon: "", label: "Search", color: "orange" },
  "?": { icon: "", label: "Search", color: "orange" },
  "=": { icon: "", label: "Expression", color: "violet" },
  "@": { icon: "", label: "Input", color: "teal" },
};

export function CmdlineComponent() {
  const { options } = useEditor();
  const { emit, highlights } = useNeovimWorkspace();
  const [state, setState] = React.useState<States>({ cmdline: [], contents: [], pos: 0, prompt: "", indent: 0 });

  React.useEffect(() => {
    emit.on(neovimEvents.notice.cmdlineShown, onNeovimCmdlineShown);
    emit.on(neovimEvents.notice.cmdlineCursorMoved, onNeovimCmdlineCursorMoved);
    emit.on(neovimEvents.notice.cmdlineSpecialShown, onNeovimCmdlineSpecialShown);
    emit.on(neovimEvents.notice.cmdlineBlockShown, onNeovimCmdlineBlockShown);
    emit.on(neovimEvents.notice.cmdlineBlockHidden, onNeovimCmdlineBlockHidden);

    return () => {
      emit.off(neovimEvents.notice.cmdlineShown, onNeovimCmdlineShown);
      emit.off(neovimEvents.notice.cmdlineCursorMoved, onNeovimCmdlineCursorMoved);
      emit.off(neovimEvents.notice.cmdlineSpecialShown, onNeovimCmdlineSpecialShown);
      emit.off(neovimEvents.notice.cmdlineBlockShown, onNeovimCmdlineBlockShown);
      emit.off(neovimEvents.notice.cmdlineBlockHidden, onNeovimCmdlineBlockHidden);
    };
  }, []);

  function getPos(cmdline: States["cmdline"], pos: number) {
    let result = 0;
    for (; pos >= 0; result++) {
      pos -= encodeURIComponent(cmdline[result]?.c || " ").replace(/%../g, "x").length;
    }
    return result - 1;
  }

  function convertContent(content: string[][], indent: number) {
    let result: States["cmdline"] = [];
    let i = 0;

    for (; i < indent; i++) {
      result.push({ hl: "0", c: " " });
    }
    content.forEach(([hl, text]) => {
      result = result.concat(text.split("").map(c => ({ hl, c })));
    });
    content.length && result.push({ hl: "0", c: " " });

    return result;
  }

  function onNeovimCmdlineShown(cmd: string[][], pos: number, prompt: string, indent: number) {
    setState(state => {
      const cmdline = convertContent(cmd, indent);

      if (cmdline.length) {
        pos = getPos(cmdline, pos + indent);
      }

      return { ...state, cmdline, pos, prompt, indent };
    });
  }

  function onNeovimCmdlineCursorMoved(pos: number) {
    setState(state => {
      if (pos < state.cmdline.length) {
        pos = getPos(state.cmdline, pos + state.indent);
      }
      return { ...state, pos };
    });
  }

  function onNeovimCmdlineSpecialShown(c: string, shift: boolean) {
    setState(state => {
      const cmdline = state.cmdline;
      const pos = shift ? state.pos + 1 : state.pos;

      cmdline.splice(state.pos, 0, { hl: "0", c });

      return { ...state, cmdline, pos };
    });
  }

  function onNeovimCmdlineBlockShown(lines: string[][][]) {
    setState(state => ({
      ...state,
      contents: [
        ...state.contents,
        ...lines.map(line => convertContent(line, 0)),
      ]
    }));
  }

  function onNeovimCmdlineBlockHidden() {
    setState(state => ({ ...state, contents: [], cmdline: [] }));
  }

  function getKind() {
    return kinds[state.prompt] || { icon: "", label: state.prompt.trim() || "Input", color: "teal" };
  }

  function renderCmdline(cmdline: States["cmdline"], cursor: boolean) {
    return cmdline.map(({hl, c}, i) => {
      const reverse = cursor && i === state.pos;
      c = c.charCodeAt(0) < 0x20 ? `^${String.fromCharCode(c.charCodeAt(0) + 0x40)}` : c;
      return (hl || reverse) ? <div className="inline-block" style={highlights.style(hl, { reverse })} key={i}>{ c }</div> : c;
    });
  }

  const kind = getKind();
  const { background, color, fontFamily } = highlights.style("0");

  return options.ext_cmdline && state.cmdline.length > 0 && (
    <div ref={trackMenu} className="envim-cmdline animate fade-in" style={{ background, color, fontFamily, "--cmdline-color": `var(--mantine-color-${kind.color}-filled)` } as React.CSSProperties}>
      <div className="envim-cmdline-title"><i>{ kind.icon }</i>{ kind.label }</div>
      {state.contents.map((content, i) => <div key={i}>{ renderCmdline(content, false) }</div>)}
      <div>{ renderCmdline(state.cmdline, true) }</div>
    </div>
  );
}
