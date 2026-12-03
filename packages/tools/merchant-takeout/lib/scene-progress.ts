import type { SceneProgress } from "./types";

/** 旧店铺缺 sceneProgress 时的默认趣味进度（客户端安全，无 node: 依赖） */
export function defaultSceneProgress(): SceneProgress {
  return {
    version: 1,
    cat: { affinity: 0 },
    plants: {
      hall: { level: 0, waterCount: 0 },
      kitchen: { level: 0, waterCount: 0 },
    },
  };
}
