"use client";

import { useEffect, useRef, useCallback } from "react";
import * as THREE from "three";
import type { FloorplanScene } from "./types";
import { buildSceneRoot, computeTransform, disposeObjectTree } from "./scene-objects";

interface FloorplanScene3DProps {
  scene: FloorplanScene;
  cameraRevision: number;
  onWebglError: () => void;
}

const DEFAULT_ORBIT = { theta: 0, phi: 1.05, radius: 14 };

export default function FloorplanScene3D({ scene, cameraRevision, onWebglError }: FloorplanScene3DProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<{
    renderer: THREE.WebGLRenderer;
    sceneRoot: THREE.Scene;
    camera: THREE.OrthographicCamera;
    modelGroup: THREE.Group | null;
    orbit: { theta: number; phi: number; radius: number };
    size: { w: number; h: number };
    disposed: boolean;
  } | null>(null);
  const controlsRef = useRef<{
    dragging: boolean;
    lastX: number;
    lastY: number;
    pointers: Map<number, { x: number; y: number }>;
    pinchDist: number;
  }>({ dragging: false, lastX: 0, lastY: 0, pointers: new Map(), pinchDist: 0 });

  const render = useCallback(() => {
    const e = engineRef.current;
    if (!e || e.disposed) return;
    e.renderer.render(e.sceneRoot, e.camera);
  }, []);

  const fitCamera = useCallback((w: number, h: number) => {
    const e = engineRef.current;
    if (!e || e.disposed) return;
    const aspect = w / (h || 1);
    e.camera.left = -e.orbit.radius * aspect;
    e.camera.right = e.orbit.radius * aspect;
    e.camera.top = e.orbit.radius;
    e.camera.bottom = -e.orbit.radius;
    e.camera.updateProjectionMatrix();
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const isMobile = window.matchMedia("(max-width: 768px)").matches;
    const dpr = Math.min(isMobile ? 1.25 : 2, window.devicePixelRatio || 1);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    } catch {
      onWebglError();
      return;
    }

    renderer.setPixelRatio(dpr);
    renderer.domElement.style.display = "block";
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.touchAction = "none";
    renderer.shadowMap.enabled = !isMobile;
    container.appendChild(renderer.domElement);

    const glLostHandler = (e: Event) => {
      e.preventDefault();
      onWebglError();
    };
    renderer.domElement.addEventListener("webglcontextlost", glLostHandler);

    const sceneRoot = new THREE.Scene();
    sceneRoot.background = new THREE.Color(0xf5f0e8);

    const t = computeTransform(scene);
    const r = t.width * t.s > t.height * t.s ? t.width * t.s : t.height * t.s;
    const initialRadius = r * 0.9;

    const camera = new THREE.OrthographicCamera(-initialRadius, initialRadius, initialRadius, -initialRadius, 0.1, 100);
    const orbit = { ...DEFAULT_ORBIT, radius: initialRadius * 1.3 };

    const hemi = new THREE.HemisphereLight(0xddeeff, 0x4a3b2a, isMobile ? 0.7 : 1.0);
    sceneRoot.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff8ea, isMobile ? 0.8 : 1.4);
    sun.position.set(10, 20, 10);
    sun.castShadow = !isMobile;
    sceneRoot.add(sun);

    const ambient = new THREE.AmbientLight(0xffffff, isMobile ? 0.3 : 0.5);
    sceneRoot.add(ambient);

    const modelGroup = buildSceneRoot(scene, isMobile ? "mobile" : "desktop");
    sceneRoot.add(modelGroup);

    const updateCamera = () => {
      const { theta, phi, radius: rad } = orbit;
      const x = rad * Math.cos(phi) * Math.sin(theta);
      const y = rad * Math.sin(phi);
      const z = rad * Math.cos(phi) * Math.cos(theta);
      camera.position.set(x, y, z);
      camera.lookAt(0, 0, 0);
    };
    updateCamera();

    const fit = () => {
      const rect = container.getBoundingClientRect();
      const w = rect.width, h = rect.height;
      if (w <= 0 || h <= 0) return;
      renderer.setSize(w, h, false);
      fitCamera(w, h);
      if (engineRef.current) engineRef.current.size = { w, h };
    };
    fit();

    const engine = { renderer, sceneRoot, camera, modelGroup, orbit, size: { w: 0, h: 0 }, disposed: false };
    engineRef.current = engine;

    const ro = new ResizeObserver(fit);
    ro.observe(container);

    const onPointerDown = (e: PointerEvent) => {
      const c = controlsRef.current;
      c.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (c.pointers.size === 2) {
        const [p1, p2] = [...c.pointers.values()];
        c.pinchDist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      }
      if (c.pointers.size === 1) {
        c.dragging = true;
        c.lastX = e.clientX;
        c.lastY = e.clientY;
      }
      container.setPointerCapture?.(e.pointerId);
    };

    const onPointerMove = (e: PointerEvent) => {
      const c = controlsRef.current;
      if (!c.pointers.has(e.pointerId)) return;
      c.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (c.pointers.size === 2 && c.pinchDist > 0) {
        const [p1, p2] = [...c.pointers.values()];
        const d = Math.hypot(p2.x - p1.x, p2.y - p1.y);
        const factor = c.pinchDist / d;
        orbit.radius = Math.max(2, Math.min(60, orbit.radius * factor));
        c.pinchDist = d;
        updateCamera();
        fitCamera(engine.size.w, engine.size.h);
        render();
        return;
      }

      if (c.pointers.size === 1 && c.dragging) {
        const dx = e.clientX - c.lastX;
        const dy = e.clientY - c.lastY;
        c.lastX = e.clientX;
        c.lastY = e.clientY;
        orbit.theta -= dx * 0.008;
        orbit.phi = Math.max(0.1, Math.min(Math.PI / 2 - 0.05, orbit.phi + dy * 0.008));
        updateCamera();
        render();
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      const c = controlsRef.current;
      c.pointers.delete(e.pointerId);
      if (c.pointers.size < 2) c.pinchDist = 0;
    };

    const onPointerCancel = (e: PointerEvent) => {
      controlsRef.current.pointers.delete(e.pointerId);
      if (controlsRef.current.pointers.size < 2) controlsRef.current.pinchDist = 0;
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY > 0 ? 1.1 : 0.9;
      orbit.radius = Math.max(2, Math.min(60, orbit.radius * factor));
      updateCamera();
      fitCamera(engine.size.w, engine.size.h);
      render();
    };

    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("pointermove", onPointerMove);
    renderer.domElement.addEventListener("pointerup", onPointerUp);
    renderer.domElement.addEventListener("pointercancel", onPointerCancel);
    renderer.domElement.addEventListener("wheel", onWheel, { passive: false });

    render();

    return () => {
      engine.disposed = true;
      engineRef.current = null;
      ro.disconnect();
      renderer.domElement.removeEventListener("webglcontextlost", glLostHandler);
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointermove", onPointerMove);
      renderer.domElement.removeEventListener("pointerup", onPointerUp);
      renderer.domElement.removeEventListener("pointercancel", onPointerCancel);
      renderer.domElement.removeEventListener("wheel", onWheel);
      disposeObjectTree(sceneRoot);
      renderer.dispose();
      if (container.contains(renderer.domElement)) container.removeChild(renderer.domElement);
    };
    // scene / onWebglError are intentionally omitted – renderer is created once and persists
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // scene prop change → swap model only, keep camera
  useEffect(() => {
    const e = engineRef.current;
    if (!e || e.disposed) return;

    if (e.modelGroup) {
      e.sceneRoot.remove(e.modelGroup);
      disposeObjectTree(e.modelGroup);
    }

    const isMobile = window.matchMedia("(max-width: 768px)").matches;
    const modelGroup = buildSceneRoot(scene, isMobile ? "mobile" : "desktop");
    e.sceneRoot.add(modelGroup);
    e.modelGroup = modelGroup;
    render();
  }, [scene, render]);

  // cameraRevision change → reset orbit
  useEffect(() => {
    const e = engineRef.current;
    if (!e || e.disposed) return;
    const t = computeTransform(scene);
    const r = t.width * t.s > t.height * t.s ? t.width * t.s : t.height * t.s;
    e.orbit.theta = DEFAULT_ORBIT.theta;
    e.orbit.phi = DEFAULT_ORBIT.phi;
    e.orbit.radius = r * 1.17;
    const { theta, phi, radius: rad } = e.orbit;
    e.camera.position.set(
      rad * Math.cos(phi) * Math.sin(theta),
      rad * Math.sin(phi),
      rad * Math.cos(phi) * Math.cos(theta),
    );
    e.camera.lookAt(0, 0, 0);
    fitCamera(e.size.w, e.size.h);
    render();
  }, [cameraRevision, scene, fitCamera, render]);

  return (
    <div ref={containerRef} className="w-full h-full min-h-0" />
  );
}