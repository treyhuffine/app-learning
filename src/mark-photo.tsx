import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

type Point = { x: number; y: number };
type Stroke = { points: Point[]; width: number };
/** The photo Ri reads, and the one that's kept: enough for a page's small print. */
const LONG_SIDE = 1800;

function drawStrokes(context: CanvasRenderingContext2D, strokes: Stroke[]) {
  context.save();
  // Like a highlighter: the print shows through.
  context.globalCompositeOperation = "multiply";
  context.strokeStyle = "#ffe14d"; context.lineCap = "round"; context.lineJoin = "round";
  for (const { points, width } of strokes) {
    context.lineWidth = width;
    context.beginPath();
    context.moveTo(points[0].x, points[0].y);
    for (const point of points.slice(1)) context.lineTo(point.x, point.y);
    if (points.length === 1) context.lineTo(points[0].x + 0.01, points[0].y);
    context.stroke();
  }
  context.restore();
}

/** The photo they took, to draw over the words they want. One finger draws, two move and zoom. */
export function MarkPhoto({ file, onUse, onCancel }: { file: File; onUse(photo: File): void; onCancel(): void }) {
  const canvas = useRef<HTMLCanvasElement>(null), box = useRef<HTMLDivElement>(null);
  const [picture, setPicture] = useState<ImageBitmap | null>(null);
  const [problem, setProblem] = useState("");
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [busy, setBusy] = useState(false);
  const drawing = useRef<Stroke | null>(null);
  /** Where the photo sits: screen = photo × scale + offset. */
  const view = useRef({ scale: 1, x: 0, y: 0, fit: 1 });
  const fingers = useRef(new Map<number, Point>());
  const strokesNow = useRef(strokes); strokesNow.current = strokes;

  useEffect(() => {
    let open: ImageBitmap | null = null, active = true;
    createImageBitmap(file).then((bitmap) => { open = bitmap; if (active) setPicture(bitmap); else bitmap.close(); },
      () => { if (active) setProblem("This photo couldn’t be opened. Try a JPEG or PNG."); });
    return () => { active = false; open?.close(); };
  }, [file]);
  const paint = useCallback(() => {
    const element = canvas.current, context = element?.getContext("2d");
    if (!element || !context || !picture) return;
    const dots = Math.min(devicePixelRatio || 1, 2), { scale, x, y } = view.current;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, element.width, element.height);
    context.setTransform(scale * dots, 0, 0, scale * dots, x * dots, y * dots);
    context.drawImage(picture, 0, 0);
    drawStrokes(context, drawing.current ? [...strokesNow.current, drawing.current] : strokesNow.current);
  }, [picture]);
  const place = useCallback((next: { scale: number; x: number; y: number }) => {
    const area = box.current!.getBoundingClientRect(), { fit } = view.current;
    const scale = Math.min(Math.max(next.scale, fit), fit * 8);
    // Never lost off an edge: smaller than the screen sits in the middle, larger covers it.
    const keep = (at: number, size: number, room: number) => size <= room ? (room - size) / 2 : Math.min(0, Math.max(room - size, at));
    view.current = { fit, scale, x: keep(next.x, picture!.width * scale, area.width), y: keep(next.y, picture!.height * scale, area.height) };
    paint();
  }, [picture, paint]);
  useEffect(() => {
    if (!picture) return;
    const fitIn = () => {
      const area = box.current!.getBoundingClientRect(), dots = Math.min(devicePixelRatio || 1, 2);
      canvas.current!.width = Math.round(area.width * dots); canvas.current!.height = Math.round(area.height * dots);
      const fit = Math.min(area.width / picture.width, area.height / picture.height), was = view.current;
      view.current = { ...was, fit };
      place(was.scale > was.fit ? was : { scale: fit, x: 0, y: 0 });
    };
    fitIn();
    const watch = new ResizeObserver(fitIn);
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, [picture, place]);
  useEffect(paint, [paint, strokes]);
  useEffect(() => {
    const element = box.current!;
    const wheel = (event: WheelEvent) => {
      if (!picture) return;
      event.preventDefault();
      const area = element.getBoundingClientRect(), { scale, x, y } = view.current;
      if (!event.ctrlKey && !event.metaKey) { place({ scale, x: x - event.deltaX, y: y - event.deltaY }); return; }
      const next = scale * Math.exp(-event.deltaY / 150), at = { x: event.clientX - area.left, y: event.clientY - area.top };
      place({ scale: next, x: at.x - (at.x - x) * next / scale, y: at.y - (at.y - y) * next / scale });
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, [picture, place]);

  const here = (event: React.PointerEvent) => { const area = box.current!.getBoundingClientRect(); return { x: event.clientX - area.left, y: event.clientY - area.top }; };
  const onPhoto = ({ x, y }: Point) => ({ x: (x - view.current.x) / view.current.scale, y: (y - view.current.y) / view.current.scale });
  const down = (event: React.PointerEvent) => {
    if (!picture || (event.pointerType === "mouse" && event.button !== 0)) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    fingers.current.set(event.pointerId, here(event));
    // A second finger means they're moving it, not drawing.
    drawing.current = fingers.current.size === 1 ? { points: [onPhoto(here(event))], width: 20 / view.current.scale } : null;
    paint();
  };
  const move = (event: React.PointerEvent) => {
    const from = fingers.current.get(event.pointerId);
    if (!from) return;
    const to = here(event);
    if (fingers.current.size >= 2) {
      const [a, b] = [...fingers.current.entries()].slice(0, 2);
      const before = [a[1], b[1]], after = [a[0] === event.pointerId ? to : a[1], b[0] === event.pointerId ? to : b[1]];
      const middle = ([p, q]: Point[]) => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }), apart = ([p, q]: Point[]) => Math.hypot(p.x - q.x, p.y - q.y) || 1;
      const { scale, x, y } = view.current, next = Math.min(Math.max(scale * apart(after) / apart(before), view.current.fit), view.current.fit * 8), m = middle(before), n = middle(after);
      place({ scale: next, x: n.x - (m.x - x) * next / scale, y: n.y - (m.y - y) * next / scale });
    } else if (drawing.current) {
      const moves = event.nativeEvent.getCoalescedEvents?.() ?? [];
      const area = box.current!.getBoundingClientRect();
      for (const one of moves.length ? moves : [event.nativeEvent]) drawing.current.points.push(onPhoto({ x: one.clientX - area.left, y: one.clientY - area.top }));
      paint();
    }
    fingers.current.set(event.pointerId, to);
  };
  const up = (event: React.PointerEvent) => {
    if (!fingers.current.delete(event.pointerId)) return;
    const stroke = drawing.current;
    drawing.current = null;
    if (stroke && event.type !== "pointercancel") setStrokes((all) => [...all, stroke]); else paint();
  };
  const use = async () => {
    setBusy(true);
    try {
      const scale = Math.min(1, LONG_SIDE / Math.max(picture!.width, picture!.height));
      const out = document.createElement("canvas");
      out.width = Math.round(picture!.width * scale); out.height = Math.round(picture!.height * scale);
      const context = out.getContext("2d")!;
      context.fillStyle = "#fff"; context.fillRect(0, 0, out.width, out.height);
      context.scale(scale, scale);
      context.drawImage(picture!, 0, 0);
      drawStrokes(context, strokes);
      const blob = await new Promise<Blob | null>((done) => out.toBlob(done, "image/jpeg", 0.86));
      if (!blob) throw new Error("This photo couldn’t be used. Try taking it again.");
      onUse(new File([blob], "page.jpg", { type: "image/jpeg" }));
    } catch (error) { setProblem((error as Error).message); setBusy(false); }
  };
  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { event.stopPropagation(); onCancel(); } };
    document.addEventListener("keydown", escape, true);
    return () => document.removeEventListener("keydown", escape, true);
  }, [onCancel]);
  return createPortal(<div className="mark-photo" role="dialog" aria-modal="true" aria-label="Choose the words in your photo">
    <div className="mark-head"><button type="button" autoFocus onClick={onCancel}>Cancel</button>{strokes.length > 0 && <button type="button" onClick={() => setStrokes((all) => all.slice(0, -1))}>Undo</button>}</div>
    <div className="mark-area" ref={box} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}><canvas ref={canvas} aria-hidden="true" /></div>
    <div className="mark-foot">{problem ? <p role="alert">{problem}</p> : <p>Draw over the words you want</p>}
      <button type="button" className="use" disabled={!picture || busy} onClick={() => void use()}>{strokes.length ? "Use these words" : "Use the whole page"}</button></div>
  </div>, document.body);
}

/** The Photo button's file, asked for by the phone's own camera or photo picker. */
export function usePhotoPicker(onUse: (photo: File) => void, onClose?: () => void) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const close = () => { setFile(null); onClose?.(); };
  return {
    choose: () => input.current?.click(),
    marking: !!file,
    screen: <><input ref={input} type="file" accept="image/*" hidden aria-label="Photo of a page" onChange={(event) => { const chosen = event.currentTarget.files?.[0]; event.currentTarget.value = ""; if (chosen) setFile(chosen); }} />
      {file && <MarkPhoto file={file} onCancel={close} onUse={(photo) => { setFile(null); onUse(photo); }} />}</>,
  };
}
