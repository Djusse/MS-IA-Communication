/**
 * Lecture et écriture des scripts de la revue Pipeline V2.
 *
 * Le backend stocke le script d'une ligne sous forme de scènes sérialisées
 * (tableau JSON, ou objet `{ scenes, legende }`). L'écran de revue doit
 * présenter ces scènes en clair — en lecture comme en édition — tout en
 * réécrivant exactement la même structure, sinon la composition vidéo perd le
 * découpage en scènes et les identifiants de narration.
 */

export interface ParsedScene {
  /** Rang dans la liste d'origine : sert à réécrire la bonne entrée. */
  position: number;
  index: number;
  title: string;
  narration: string;
}

export interface ParsedReviewScript {
  scenes: ParsedScene[] | null;
  raw: string;
}

const NARRATION_KEYS = ['narration', 'script', 'text', 'texte'] as const;

function readNarration(scene: Record<string, unknown>): string {
  for (const key of NARRATION_KEYS) {
    const value = scene[key];
    if (typeof value === 'string' && value.trim()) return value;
  }
  return '';
}

/** Index de l'accolade fermante correspondant à `start`, ou -1 si absente. */
function findBalancedEnd(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let position = start; position < text.length; position += 1) {
    const char = text[position];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) return position;
    }
  }
  return -1;
}

/**
 * Récupère les objets complets d'une sortie tronquée.
 *
 * Un modèle qui atteint sa limite de tokens laisse le JSON inachevé : l'objet
 * englobant est illisible alors que les scènes déjà écrites sont intactes.
 */
function salvageObjects(text: string): unknown[] {
  const objects: unknown[] = [];
  let position = 0;

  while (position < text.length) {
    const start = text.indexOf('{', position);
    if (start === -1) break;
    const end = findBalancedEnd(text, start);
    if (end === -1) {
      position = start + 1;
      continue;
    }
    try {
      objects.push(JSON.parse(text.slice(start, end + 1)));
      position = end + 1;
    } catch {
      position = start + 1;
    }
  }

  return objects;
}

function readList(payload: unknown): unknown[] | null {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === 'object') {
    const scenes = (payload as Record<string, unknown>).scenes;
    if (Array.isArray(scenes)) return scenes;
  }
  return null;
}

/**
 * Découpe un script en scènes lisibles. `scenes` vaut `null` pour un contenu
 * libre (message LinkedIn, texte brut) : l'appelant l'affiche alors tel quel.
 */
export function parseReviewScript(content: string): ParsedReviewScript {
  const raw = content || '';
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
    return { scenes: null, raw };
  }

  let payload: unknown;
  try {
    payload = JSON.parse(trimmed);
  } catch {
    // Sortie tronquée : on affiche les scènes complètes plutôt que le JSON brut.
    payload = salvageObjects(trimmed);
  }

  const list = readList(payload);
  if (!list || list.length === 0) {
    return { scenes: null, raw };
  }

  const scenes: ParsedScene[] = [];
  list.forEach((item, position) => {
    if (typeof item === 'string') {
      if (item.trim()) {
        scenes.push({
          position,
          index: position + 1,
          title: `Scène ${position + 1}`,
          narration: item.trim(),
        });
      }
      return;
    }
    if (item && typeof item === 'object') {
      const scene = item as Record<string, unknown>;
      const narration = readNarration(scene).trim();
      if (!narration) return;
      scenes.push({
        position,
        index: Number(scene.index) || position + 1,
        title: String(scene.title || `Scène ${position + 1}`),
        narration,
      });
    }
  });

  return { scenes: scenes.length ? scenes : null, raw };
}

function rewriteList(list: unknown[], scenes: ParsedScene[], timestamp: string): unknown[] {
  const byPosition = new Map(scenes.map(scene => [scene.position, scene]));

  return list.map((item, position) => {
    const scene = byPosition.get(position);
    if (!scene) return item;

    const title = scene.title.trim() || `Scène ${scene.index}`;
    const narration = scene.narration.trim();

    if (item && typeof item === 'object' && !Array.isArray(item)) {
      const source = item as Record<string, unknown>;
      const edited =
        readNarration(source).trim() !== narration || String(source.title || '').trim() !== title;
      const next: Record<string, unknown> = { ...source, title, narration };
      // Les alias historiques réintroduiraient l'ancien texte à la lecture.
      delete next.script;
      delete next.text;
      delete next.texte;
      if (edited) {
        next.is_dirty = true;
        next.updated_at = timestamp;
      }
      return next;
    }

    // Une liste de chaînes est normalisée en scènes pour conserver le titre.
    return { index: scene.index, title, narration, is_dirty: true, updated_at: timestamp };
  });
}

/**
 * Réécrit `original` en conservant sa structure et ses champs annexes
 * (`id`, `legende`…). Les scènes modifiées sont marquées `is_dirty`, comme le
 * fait l'éditeur de script du parcours manuel.
 */
export function serializeReviewScript(original: string, scenes: ParsedScene[]): string {
  const timestamp = new Date().toISOString();
  const trimmed = (original || '').trim();
  const structured = trimmed.startsWith('{') || trimmed.startsWith('[');
  // Un contenu tronqué ne peut pas être réécrit à l'identique : on repart d'un
  // tableau de scènes propre, ce qui répare la ligne au premier enregistrement.
  const fallback = structured
    ? JSON.stringify(
        scenes
          .filter(scene => scene.narration.trim())
          .map((scene, position) => ({
            index: scene.index || position + 1,
            title: scene.title.trim() || `Scène ${position + 1}`,
            narration: scene.narration.trim(),
            is_dirty: true,
            updated_at: timestamp,
          })),
      )
    : scenes
        .map(scene => scene.narration.trim())
        .filter(Boolean)
        .join('\n\n');

  let payload: unknown;
  try {
    payload = JSON.parse(trimmed);
  } catch {
    return fallback;
  }

  if (Array.isArray(payload)) {
    return JSON.stringify(rewriteList(payload, scenes, timestamp));
  }
  if (payload && typeof payload === 'object') {
    const source = payload as Record<string, unknown>;
    if (Array.isArray(source.scenes)) {
      return JSON.stringify({ ...source, scenes: rewriteList(source.scenes, scenes, timestamp) });
    }
  }
  return fallback;
}
