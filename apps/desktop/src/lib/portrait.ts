import { useEffect, useState, useSyncExternalStore } from "react";

export interface Portrait {
  image: Blob;
  name: string;
  enabled: boolean;
  mouth: { x: number; y: number; width: number; movement?: number };
}

const STORE = "portraits";
const KEY = "tutor";
let database: Promise<IDBDatabase> | undefined;
let initialLoad: Promise<void> | undefined;
let portrait: Portrait | null = null;
const listeners = new Set<() => void>();

function openDatabase(): Promise<IDBDatabase> {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open("mentoros-portrait", 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  }).catch((error) => {
    database = undefined;
    throw error;
  });
  return database;
}

function publish(value: Portrait | null) {
  portrait = value;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function loadPortrait() {
  initialLoad ??= openDatabase().then((db) => new Promise<void>((resolve, reject) => {
    const request = db.transaction(STORE).objectStore(STORE).get(KEY);
    request.onsuccess = () => { publish(request.result ?? null); resolve(); };
    request.onerror = () => reject(request.error);
  })).catch(() => {});
  return initialLoad;
}

export function usePortrait() {
  useEffect(() => { if (typeof indexedDB !== "undefined") void loadPortrait(); }, []);
  return useSyncExternalStore(subscribe, () => portrait);
}

export function usePortraitUrl(image?: Blob) {
  const [current, setCurrent] = useState<{ image: Blob; url: string }>();
  useEffect(() => {
    if (!image) return;
    const url = URL.createObjectURL(image);
    setCurrent({ image, url });
    return () => URL.revokeObjectURL(url);
  }, [image]);
  return current?.image === image ? current?.url : undefined;
}

export async function savePortrait(value: Portrait | null) {
  await loadPortrait();
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("Could not save the portrait."));
    const store = tx.objectStore(STORE);
    if (value) store.put(value, KEY);
    else store.delete(KEY);
  });
  publish(value);
}

export async function readJpeg(file: File): Promise<Portrait> {
  if (file.size > 20 * 1024 * 1024) throw new Error("Choose a JPEG under 20 MB.");
  const header = new Uint8Array(await file.slice(0, 3).arrayBuffer());
  if (header[0] !== 0xff || header[1] !== 0xd8 || header[2] !== 0xff) {
    throw new Error("Choose a JPEG image (.jpg or .jpeg).");
  }
  const image = file.slice(0, file.size, "image/jpeg");
  const url = URL.createObjectURL(image);
  try {
    const check = new Image();
    check.src = url;
    await check.decode();
  } catch {
    throw new Error("This JPEG could not be opened. Try exporting it again.");
  } finally {
    URL.revokeObjectURL(url);
  }
  return { image, name: file.name, enabled: true, mouth: { x: 50, y: 50, width: 28 } };
}
