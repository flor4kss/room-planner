import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Opening, Outlet, PlannerData, Room, RoomObject, Selection, Viewpoint, WallId } from './types';
import {
  DEFAULT_ROOM,
  clamp,
  fitOpening,
  fitOutlet,
  normalizeData,
  normAngle,
  round1,
  wallLength,
} from './defaults';

interface PlannerState extends PlannerData {
  selection: Selection;
  setRoom: (patch: Partial<Room>) => void;
  addObject: (o: RoomObject) => void;
  updateObject: (id: string, patch: Partial<RoomObject>) => void;
  removeObject: (id: string) => void;
  duplicateObject: (id: string) => void;
  addOpening: (o: Opening) => void;
  updateOpening: (id: string, patch: Partial<Opening>) => void;
  removeOpening: (id: string) => void;
  addOutlet: (o: Outlet) => void;
  updateOutlet: (id: string, patch: Partial<Outlet>) => void;
  removeOutlet: (id: string) => void;
  addViewpoint: (v: Viewpoint) => void;
  updateViewpoint: (id: string, patch: Partial<Viewpoint>) => void;
  removeViewpoint: (id: string) => void;
  select: (s: Selection) => void;
  removeSelected: () => void;
  replaceAll: (data: PlannerData) => void;
  resetAll: () => void;
}

export const usePlanner = create<PlannerState>()(
  persist(
    (set, get) => ({
      room: { ...DEFAULT_ROOM },
      objects: [],
      openings: [],
      outlets: [],
      viewpoints: [],
      selection: null,

      setRoom: (patch) =>
        set((s) => {
          const room: Room = {
            width: clamp(patch.width ?? s.room.width, 50, 3000),
            depth: clamp(patch.depth ?? s.room.depth, 50, 3000),
            height: clamp(patch.height ?? s.room.height, 100, 600),
          };
          return {
            room,
            openings: s.openings.map((o) => fitOpening(o, room)),
            outlets: s.outlets.map((u) => fitOutlet(u, room)),
            viewpoints: s.viewpoints.map((v) => ({
              ...v,
              x: clamp(v.x, 0, room.width),
              z: clamp(v.z, 0, room.depth),
            })),
          };
        }),

      addObject: (o) => set((s) => ({ objects: [...s.objects, o], selection: { kind: 'object', id: o.id } })),

      updateObject: (id, patch) =>
        set((s) => ({
          objects: s.objects.map((o) => {
            if (o.id !== id) return o;
            const next = { ...o, ...patch };
            if (patch.rotation !== undefined) next.rotation = normAngle(next.rotation);
            // у объекта с объёмной моделью размеры масштабируют все части (если части не заданы этим же патчем)
            if (o.parts?.length && !('parts' in patch) && (patch.width !== undefined || patch.depth !== undefined || patch.height !== undefined)) {
              const sx = patch.width !== undefined && o.width > 0 ? next.width / o.width : 1;
              const sz = patch.depth !== undefined && o.depth > 0 ? next.depth / o.depth : 1;
              const sy = patch.height !== undefined && o.height > 0 ? next.height / o.height : 1;
              if (sx !== 1 || sz !== 1 || sy !== 1) {
                next.parts = o.parts.map((p) => ({
                  ...p,
                  y0: round1(p.y0 * sy),
                  y1: round1(p.y1 * sy),
                  points: p.points.map((pt) => ({ x: round1(pt.x * sx), z: round1(pt.z * sz) })),
                }));
              }
            }
            return next;
          }),
        })),

      removeObject: (id) =>
        set((s) => ({
          objects: s.objects.filter((o) => o.id !== id),
          selection: s.selection?.kind === 'object' && s.selection.id === id ? null : s.selection,
        })),

      duplicateObject: (id) => {
        const s = get();
        const src = s.objects.find((o) => o.id === id);
        if (!src) return;
        const copy: RoomObject = {
          ...src,
          id: `${src.id}_copy_${Math.random().toString(36).slice(2, 6)}`,
          name: `${src.name} (копия)`,
          x: clamp(src.x + 25, 0, s.room.width),
          z: clamp(src.z + 25, 0, s.room.depth),
          zone: { ...src.zone },
          power: { ...src.power },
          parts: src.parts?.map((p) => ({ ...p, points: p.points.map((pt) => ({ ...pt })) })),
        };
        set({ objects: [...s.objects, copy], selection: { kind: 'object', id: copy.id } });
      },

      addOpening: (o) => set((s) => ({ openings: [...s.openings, fitOpening(o, s.room)], selection: { kind: 'opening', id: o.id } })),

      updateOpening: (id, patch) =>
        set((s) => ({
          openings: s.openings.map((o) => {
            if (o.id !== id) return o;
            const merged = { ...o, ...patch };
            if (merged.kind === 'window') {
              merged.doorSwing = 'none';
              merged.sill = Math.max(0, merged.sill);
            } else {
              merged.sill = 0;
            }
            return fitOpening(merged, s.room);
          }),
        })),

      removeOpening: (id) =>
        set((s) => ({
          openings: s.openings.filter((o) => o.id !== id),
          selection: s.selection?.kind === 'opening' && s.selection.id === id ? null : s.selection,
        })),

      addOutlet: (u) => set((s) => ({ outlets: [...s.outlets, fitOutlet(u, s.room)], selection: { kind: 'outlet', id: u.id } })),

      updateOutlet: (id, patch) =>
        set((s) => ({
          outlets: s.outlets.map((u) => (u.id === id ? fitOutlet({ ...u, ...patch }, s.room) : u)),
        })),

      removeOutlet: (id) =>
        set((s) => ({
          outlets: s.outlets.filter((u) => u.id !== id),
          selection: s.selection?.kind === 'outlet' && s.selection.id === id ? null : s.selection,
        })),

      addViewpoint: (v) => set((s) => ({ viewpoints: [...s.viewpoints, v] })),

      updateViewpoint: (id, patch) =>
        set((s) => ({
          viewpoints: s.viewpoints.map((v) => {
            if (v.id !== id) return v;
            const next = { ...v, ...patch };
            if (typeof next.name === 'string') next.name = next.name.trim().slice(0, 40) || v.name;
            return next;
          }),
        })),

      removeViewpoint: (id) => set((s) => ({ viewpoints: s.viewpoints.filter((v) => v.id !== id) })),

      select: (selection) => set({ selection }),

      removeSelected: () => {
        const s = get();
        const sel = s.selection;
        if (!sel) return;
        if (sel.kind === 'object') s.removeObject(sel.id);
        else if (sel.kind === 'opening') s.removeOpening(sel.id);
        else s.removeOutlet(sel.id);
      },

      replaceAll: (data) => {
        const norm = normalizeData(data);
        set({ ...norm, selection: null });
      },

      resetAll: () =>
        set({ room: { ...DEFAULT_ROOM }, objects: [], openings: [], outlets: [], viewpoints: [], selection: null }),
    }),
    {
      name: 'room-planner-v1',
      version: 1,
      partialize: (s) => ({
        room: s.room,
        objects: s.objects,
        openings: s.openings,
        outlets: s.outlets,
        viewpoints: s.viewpoints,
      }),
      merge: (persisted, current) => {
        const norm = normalizeData((persisted ?? {}) as Partial<PlannerData>);
        return { ...current, ...norm };
      },
    },
  ),
);

export function getPlannerData(): PlannerData {
  const s = usePlanner.getState();
  return { room: s.room, objects: s.objects, openings: s.openings, outlets: s.outlets, viewpoints: s.viewpoints };
}

/** Пересчитывает offset/width проёма при смене стены или размеров */
export function clampToWall(offset: number, width: number, room: Room, wall: WallId): number {
  const len = wallLength(room, wall);
  return round1(clamp(offset, 0, Math.max(0, len - width)));
}
