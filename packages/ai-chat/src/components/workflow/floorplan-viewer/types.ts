export interface FloorplanWall {
  id: string;
  kind: "existing" | "built";
  bearing: boolean;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  thickness: number;
}

export interface FloorplanOpening {
  id: string;
  type: "door" | "window";
  wallId: string;
  pos: number;
  length: number;
}

export interface FloorplanRoom {
  id: string;
  label: string;
  usage: string;
  bbox: [number, number, number, number];
}

export interface FloorplanFurniture {
  type: string;
  bbox: [number, number, number, number];
}

export interface FloorplanSceneDetails {
  summary: string;
  tier: string;
  demolishedWallIds: string[];
  safetyNotes: string[];
  checks: { rule: string; pass: boolean; note?: string }[];
  roomChanges: { roomId: string; newLabel: string }[];
}

export interface FloorplanScene {
  version: 1;
  id: string;
  title: string;
  style: string;
  canvas: { width: number; height: number; mmPerPx: number | null };
  walls: FloorplanWall[];
  openings: FloorplanOpening[];
  rooms: FloorplanRoom[];
  furniture: FloorplanFurniture[];
  details: FloorplanSceneDetails;
  warnings: string[];
}

export interface FloorplanEffect {
  file: string;
  label: string;
  error?: string;
}

export interface FloorplanRendering {
  planId: string;
  title: string;
  scene: string;
  layout: string;
  birdview: string;
  birdviewError: string | null;
  effects: FloorplanEffect[];
}

export interface FloorplanGenerateOutput {
  output?: string;
  pages: { page: number; file: string }[];
  mdFiles: string[];
  architecture: string;
  layoutOriginal: string;
  sceneOriginal: string;
  renderings: FloorplanRendering[];
}

export interface FloorplanViewItem {
  id: string;
  title: string;
  sceneFile: string | null;
  layoutFile: string | null;
  birdviewFile: string | null;
  effects: FloorplanEffect[];
  details: FloorplanSceneDetails;
}
