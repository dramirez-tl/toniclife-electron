// ¿La foto del Checador trae un rostro? (2.5.2, como la app de las tabletas.)
//
// Es DETECCIÓN, no reconocimiento: dice cuántas caras se ven, no de quién son,
// y no manda la foto a ningún lado ni guarda nada. Usa el detector de rostros
// del propio navegador del POS (que en Windows es el del sistema); el proceso
// principal lo enciende con `enable-blink-features=FaceDetector`.

interface FaceDetectorLike {
  detect(source: CanvasImageSource): Promise<unknown[]>;
}
type FaceDetectorCtor = new (options?: {
  fastMode?: boolean;
  maxDetectedFaces?: number;
}) => FaceDetectorLike;

function detectorCtor(): FaceDetectorCtor | null {
  const ctor = (globalThis as { FaceDetector?: FaceDetectorCtor }).FaceDetector;
  return typeof ctor === 'function' ? ctor : null;
}

/** Este equipo puede revisar si la foto trae un rostro. */
export function canCheckFaces(): boolean {
  return detectorCtor() !== null;
}

/**
 * Cuántos rostros se ven en la imagen. null = no se pudo revisar (el equipo no
 * tiene detector o falló): quien llama decide, y en la caja NO se bloquea la
 * checada por eso (ver faceGate).
 */
export async function countFaces(
  source: CanvasImageSource | null,
): Promise<number | null> {
  const Detector = detectorCtor();
  if (!Detector || !source) return null;
  try {
    const faces = await new Detector({ fastMode: true, maxDetectedFaces: 6 }).detect(source);
    return Array.isArray(faces) ? faces.length : null;
  } catch {
    return null;
  }
}
