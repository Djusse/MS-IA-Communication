import { parseReviewScript, serializeReviewScript } from '../reviewScript';

const SCENES_ARRAY = JSON.stringify([
  { index: 1, title: 'Accroche choc', narration: 'Vos projets dépassent leurs budgets ?', id: '9fbe017c', is_dirty: false },
  { index: 2, title: 'Constat du problème', narration: 'Délais rallongés et coûts explosés.', id: '5cffa61e', is_dirty: false },
]);

describe('parseReviewScript', () => {
  it('expose les scènes d’un tableau JSON', () => {
    const { scenes } = parseReviewScript(SCENES_ARRAY);
    expect(scenes).toHaveLength(2);
    expect(scenes?.[0]).toMatchObject({ position: 0, index: 1, title: 'Accroche choc' });
    expect(scenes?.[1].narration).toBe('Délais rallongés et coûts explosés.');
  });

  it('accepte un objet { scenes, legende }', () => {
    const payload = JSON.stringify({ scenes: [{ index: 1, title: 'Intro', narration: 'Bonjour.' }], legende: 'Ma légende' });
    expect(parseReviewScript(payload).scenes).toHaveLength(1);
  });

  it('laisse un message LinkedIn en texte libre', () => {
    expect(parseReviewScript('Message validé pendant la revue.').scenes).toBeNull();
  });

  it('retombe en texte libre sur un JSON illisible', () => {
    expect(parseReviewScript("{'scenes': [1,").scenes).toBeNull();
  });

  it('récupère les scènes complètes d’une sortie tronquée', () => {
    // Le modèle a atteint sa limite de tokens : la dernière scène et l'objet
    // englobant sont inachevés, mais les précédentes sont exploitables.
    const truncated = `{
      "scenes": [
        {"index": 1, "title": "Accroche", "narration": "Vous êtes cadre expérimenté ?"},
        {"index": 2, "title": "Plan de la vidéo", "narration": "Voici le plan que nous allons suivre."},
        {"index": 3, "title": "Problème", "narration": "Aujourd'hui les programmes rest`;

    const { scenes } = parseReviewScript(truncated);

    expect(scenes).toHaveLength(2);
    expect(scenes?.[1].title).toBe('Plan de la vidéo');
  });
});

describe('serializeReviewScript', () => {
  it('réécrit la scène modifiée sans perdre les champs annexes', () => {
    const scenes = parseReviewScript(SCENES_ARRAY).scenes!;
    scenes[0].narration = 'Vos projets tiennent-ils vraiment le budget ?';

    const saved = JSON.parse(serializeReviewScript(SCENES_ARRAY, scenes));

    expect(saved[0].narration).toBe('Vos projets tiennent-ils vraiment le budget ?');
    expect(saved[0].id).toBe('9fbe017c');
    expect(saved[0].is_dirty).toBe(true);
    expect(saved[0].updated_at).toEqual(expect.any(String));
    // La scène intacte garde son état d'origine.
    expect(saved[1]).toMatchObject({ narration: 'Délais rallongés et coûts explosés.', is_dirty: false });
    expect(saved[1].updated_at).toBeUndefined();
  });

  it('préserve la structure objet et la légende', () => {
    const payload = JSON.stringify({ scenes: [{ index: 1, title: 'Intro', narration: 'Bonjour.' }], legende: 'Ma légende' });
    const scenes = parseReviewScript(payload).scenes!;
    scenes[0].title = 'Ouverture';

    const saved = JSON.parse(serializeReviewScript(payload, scenes));

    expect(saved.legende).toBe('Ma légende');
    expect(saved.scenes[0]).toMatchObject({ title: 'Ouverture', narration: 'Bonjour.', is_dirty: true });
  });

  it('supprime les alias de narration qui masqueraient la modification', () => {
    const payload = JSON.stringify([{ index: 1, title: 'Intro', script: 'Ancien texte.' }]);
    const scenes = parseReviewScript(payload).scenes!;
    scenes[0].narration = 'Nouveau texte.';

    const saved = JSON.parse(serializeReviewScript(payload, scenes));

    expect(saved[0].narration).toBe('Nouveau texte.');
    expect(saved[0].script).toBeUndefined();
  });

  it('normalise une liste de chaînes en scènes titrées', () => {
    const payload = JSON.stringify(['Première réplique.']);
    const scenes = parseReviewScript(payload).scenes!;
    scenes[0].title = 'Accroche';

    const saved = JSON.parse(serializeReviewScript(payload, scenes));

    expect(saved[0]).toMatchObject({ index: 1, title: 'Accroche', narration: 'Première réplique.' });
  });

  it('retombe sur les narrations concaténées si l’original est du texte libre', () => {
    const scenes = parseReviewScript(SCENES_ARRAY).scenes!;
    expect(serializeReviewScript('texte libre', scenes)).toBe(
      'Vos projets dépassent leurs budgets ?\n\nDélais rallongés et coûts explosés.',
    );
  });

  it('répare un contenu tronqué en tableau de scènes propre', () => {
    const truncated = '{"scenes": [{"index": 1, "title": "Accroche", "narration": "Bonjour."}, {"index": 2, "narr';
    const scenes = parseReviewScript(truncated).scenes!;

    const saved = JSON.parse(serializeReviewScript(truncated, scenes));

    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ index: 1, title: 'Accroche', narration: 'Bonjour.' });
  });
});
