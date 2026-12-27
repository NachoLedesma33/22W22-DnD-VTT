import { BACKEND_URL } from '../config';
import { expect, test } from '../fixtures/campaign-fixture';
import {
  createCharacter,
  createScene,
  generateInviteCode,
  PNG_1PX,
  putSceneItems,
  seedTokens,
  uploadBackground,
  updateScene,
} from '../helpers/api-helpers';

async function openEmptyCombat(
  page: import('@playwright/test').Page,
  campaignId: string,
  sceneId: string,
  request: import('@playwright/test').APIRequestContext,
  charA: { id: string },
  charB: { id: string },
  extraChars: { id: string }[] = [],
) {
  await seedTokens(request, campaignId, sceneId, [
    { entityType: 'character', entityId: charA.id, x: 0, z: 0 },
    { entityType: 'character', entityId: charB.id, x: 1, z: 1 },
    ...extraChars.map((character, index) => ({
      entityType: 'character' as const,
      entityId: character.id,
      x: index + 2,
      z: index + 2,
    })),
  ]);

  await page.goto(`/campaigns/${campaignId}`);
  await page.getByTestId('fichas-toggle').click();
  await expect(page.getByText(`En escena (${2 + extraChars.length})`)).toBeVisible({ timeout: 10_000 });
  await page.getByTitle('Acciones del DM').hover();
  await page.getByTitle('Iniciativa').click();
  await expect(page.getByRole('button', { name: 'Iniciar combate' })).toBeVisible();
  await page.getByRole('button', { name: 'Iniciar combate' }).click();
  await expect(page.getByText('Ronda 1 — Turno 0/0')).toBeVisible();
}

async function worldToScreen(
  page: import('@playwright/test').Page,
  point: { x: number; y: number; z: number },
) {
  const canvas = page.locator('canvas').first();
  await expect
    .poll(async () => canvas.evaluate((element, target) => {
      const sceneCanvas = element as HTMLCanvasElement & {
        __worldToScreen?: (x: number, y: number, z: number) => { x: number; y: number };
      };
      return !!sceneCanvas.__worldToScreen?.(target.x, target.y, target.z);
    }, point), { timeout: 15_000 })
    .toBe(true);
  return canvas.evaluate((element, target) => {
    const sceneCanvas = element as HTMLCanvasElement & {
      __worldToScreen: (x: number, y: number, z: number) => { x: number; y: number };
    };
    return sceneCanvas.__worldToScreen(target.x, target.y, target.z);
  }, point);
}

async function dragSelectMapTokens(
  page: import('@playwright/test').Page,
  points: { x: number; y: number; z: number }[],
) {
  const canvas = page.locator('canvas').first();
  const projected = await Promise.all(points.map((point) =>
    worldToScreen(page, point)
  ));
  const box = await canvas.boundingBox();
  if (!box) throw new Error('canvas sin boundingBox');
  const startX = Math.min(...projected.map((point) => point.x)) - 36;
  const startY = Math.min(...projected.map((point) => point.y)) - 36;
  const endX = Math.max(...projected.map((point) => point.x)) + 36;
  const endY = Math.max(...projected.map((point) => point.y)) + 36;
  await page.keyboard.down('Control');
  try {
    await page.mouse.move(box.x + startX, box.y + startY);
    await page.mouse.down();
    await page.mouse.move(box.x + endX, box.y + endY, { steps: 8 });
    const marquee = page.getByTestId('initiative-selection-marquee');
    await expect(marquee).toBeVisible();
    await expect(marquee).toHaveCSS('border-top-width', '3px');
    await page.mouse.up();
  } finally {
    await page.keyboard.up('Control');
  }
}

async function rollInitiativeDice(page: import('@playwright/test').Page) {
  const tray = page.getByTestId('dice-tray');
  await expect(tray).toBeVisible({ timeout: 10_000 });
  const saved = page.waitForResponse(
    (response) => {
      const method = response.request().method();
      return (
        (response.url().includes('/initiative-roll') && method === 'POST') ||
        (response.url().includes('/combatants') && (method === 'POST' || method === 'PATCH'))
      );
    },
    { timeout: 30_000 },
  );
  await tray.getByTestId('initiative-dice-roll').click();
  expect((await saved).ok()).toBe(true);
}

test.describe('Initiative Tracker', () => {
  async function openWithTwoCombatants(
    page: import('@playwright/test').Page,
    campaignId: string,
    sceneId: string,
    request: import('@playwright/test').APIRequestContext,
    charA: { id: string },
    charB: { id: string },
  ) {
    await openEmptyCombat(page, campaignId, sceneId, request, charA, charB);

    // El DM elige quiénes pelean desde el pool de tokens de la escena.
    const poolBoxes = page.getByRole('checkbox');
    await expect(poolBoxes).toHaveCount(2);
    await poolBoxes.nth(0).check();
    await poolBoxes.nth(1).check();
    await page.getByRole('button', { name: 'Agregar (2)' }).click();
    await expect(page.getByText('Ronda 1 — Turno 1/2')).toBeVisible();
  }

  test('I1: start crea combate vacío y el DM selecciona a los que pelean', async ({ page, campaign, request }) => {
    const scene = await createScene(request, campaign.id, 'Escena Combate');
    const aria = await createCharacter(request, campaign.id, { name: 'Aria' });
    const borin = await createCharacter(request, campaign.id, { name: 'Borin' });

    await openWithTwoCombatants(page, campaign.id, scene.id, request, aria, borin);

    await expect(page.getByText('Aria').nth(1)).toBeVisible();
    await expect(page.getByText('Borin').nth(1)).toBeVisible();
    const initiativeInputs = page.locator('input[aria-label^="Iniciativa de"]');
    await expect(initiativeInputs).toHaveCount(2);
    await expect(initiativeInputs.first()).toHaveValue('');
    // Personajes seleccionados → esperando tirada del jugador.
    await expect(page.getByText('En espera')).toHaveCount(2);
  });

  test('I12: el DM selecciona un área sin mover cámara ni duplicar combatientes', async ({
    page,
    campaign,
    request,
  }) => {
    const scene = await createScene(request, campaign.id, 'Escena Selección Mapa');
    await uploadBackground(request, campaign.id, scene.id, {
      name: 'map.png',
      mimeType: 'image/png',
      buffer: PNG_1PX,
    });
    const aria = await createCharacter(request, campaign.id, { name: 'Aria' });
    const borin = await createCharacter(request, campaign.id, { name: 'Borin' });
    const celia = await createCharacter(request, campaign.id, { name: 'Celia' });
    await putSceneItems(request, campaign.id, scene.id, [{
      id: 'initiative-selection-image',
      name: 'Imagen sobre el mapa',
      x: 0.5,
      y: 0.5,
      rotation: 0,
      scale: 1,
      width: 1,
      height: 1,
      layer: 1,
      zIndex: 0,
      visible: true,
      locked: false,
      attachmentIds: [],
      disableAttachmentBehavior: [],
      image: `data:image/png;base64,${PNG_1PX.toString('base64')}`,
      metadata: {
        type: 'image',
        mode: 'asset',
        orientation: 'horizontal',
        aspect: 1,
        scaleX: 1,
        scaleY: 1,
        surfaceHeight: 0,
      },
    }]);

    await openEmptyCombat(page, campaign.id, scene.id, request, aria, borin, [celia]);
    await page.getByRole('checkbox', { name: 'Agregar Aria' }).check();
    await page.getByRole('button', { name: 'Agregar (1)' }).click();
    await expect(page.getByTestId('combatant-row')).toHaveCount(1);

    await page.getByRole('button', { name: 'Seleccionar en mapa' }).click();
    await expect(page.getByTestId('initiative-map-selection-hint')).toContainText(
      'arrastrá un rectángulo',
    );

    const cameraAnchorBefore = await worldToScreen(page, { x: 0, y: 1.2, z: 0 });
    await dragSelectMapTokens(page, [
      { x: 0, y: 1.2, z: 0 },
      { x: 1, y: 1.2, z: 1 },
      { x: 2, y: 1.2, z: 2 },
    ]);
    const cameraAnchorAfter = await worldToScreen(page, { x: 0, y: 1.2, z: 0 });
    expect(Math.abs(cameraAnchorAfter.x - cameraAnchorBefore.x)).toBeLessThan(1);
    expect(Math.abs(cameraAnchorAfter.y - cameraAnchorBefore.y)).toBeLessThan(1);
    await expect(page.getByTestId('initiative-map-selection-count')).toHaveText(
      '2 nuevas para agregar',
    );
    await expect(page.getByTestId('initiative-map-selection-skipped')).toContainText(
      '1 ficha ya estaba',
    );

    const addResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith('/combatants') &&
        response.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Agregar al combate' }).click();
    const added = await addResponse;
    expect(added.status()).toBe(200);
    await expect(page.getByTestId('combatant-row')).toHaveCount(3);
    await expect(page.getByText('En espera')).toHaveCount(3);

    await page.getByRole('checkbox', { name: 'Seleccionar Borin' }).check();
    await page.getByRole('checkbox', { name: 'Seleccionar Celia' }).check();
    const rollResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith('/combatants') &&
        response.request().method() === 'POST',
    );
    await page.getByRole('button', {
      name: 'Tirada grupal d6 para 2 combatientes',
    }).click();
    await rollInitiativeDice(page);
    const rolled = await rollResponse;
    expect(rolled.status()).toBe(200);

    const body = await rolled.json();
    const roster = body.combatants.filter(
      (combatant: { entity_id: string }) =>
        combatant.entity_id === borin.id || combatant.entity_id === celia.id,
    );
    expect(roster).toHaveLength(2);
    expect(roster.every(
      (combatant: { initiative: number | null }) =>
        combatant.initiative !== null &&
        combatant.initiative >= 1 &&
        combatant.initiative <= 6,
    )).toBe(true);
    expect(new Set(roster.map(
      (combatant: { roll_seq: number }) => combatant.roll_seq,
    )).size).toBe(2);
  });

  test('I2: DM tira d6 por combatiente y persiste via API', async ({ page, campaign, request }) => {
    const scene = await createScene(request, campaign.id, 'Escena Roll');
    const aria = await createCharacter(request, campaign.id, { name: 'Aria' });
    const borin = await createCharacter(request, campaign.id, { name: 'Borin' });

    await openWithTwoCombatants(page, campaign.id, scene.id, request, aria, borin);

    const postPromise = page.waitForResponse(
      (res) => res.url().includes('/combatants') && res.request().method() === 'PATCH',
      { timeout: 10_000 },
    );

    await page.getByTitle('Tirar d6').first().click();
    await rollInitiativeDice(page);

    const res = await postPromise;
    const body = await res.json();
    const ariaCc = body.combatants.find((c: { entity_id: string }) => c.entity_id === aria.id);
    expect(ariaCc.initiative).toBeGreaterThanOrEqual(1);
    expect(ariaCc.initiative).toBeLessThanOrEqual(6);

    // El que ya tiró (1-6) queda primero; el otro sigue sin tirar.
    await expect(page.locator('input[aria-label^="Iniciativa de"]').first()).toHaveValue(/^[1-6]$/);
    await expect(page.locator('input[aria-label^="Iniciativa de"]').nth(1)).toHaveValue('');
    // La tirada del DM cancela el prompt del jugador.
    await expect(page.getByText('En espera')).toHaveCount(1);
  });

  test('I3: next turn avanza el turno activo', async ({ page, campaign, request }) => {
    const scene = await createScene(request, campaign.id, 'Escena Turnos');
    const aria = await createCharacter(request, campaign.id, { name: 'Aria' });
    const borin = await createCharacter(request, campaign.id, { name: 'Borin' });

    await openWithTwoCombatants(page, campaign.id, scene.id, request, aria, borin);

    await page.getByRole('button', { name: 'Siguiente turno' }).click();

    await expect(page.getByText('Ronda 1 — Turno 2/2')).toBeVisible();
  });

  test('I4: combate y tiradas sobreviven al refresco', async ({ page, campaign, request }) => {
    const scene = await createScene(request, campaign.id, 'Escena Persist');
    const aria = await createCharacter(request, campaign.id, { name: 'Aria' });
    const borin = await createCharacter(request, campaign.id, { name: 'Borin' });

    await openWithTwoCombatants(page, campaign.id, scene.id, request, aria, borin);
    await page.getByTitle('Tirar d6').first().click();
    await rollInitiativeDice(page);
    await expect(page.locator('input[aria-label^="Iniciativa de"]').first()).toHaveValue(/^[1-6]$/);
    await page.getByRole('button', { name: 'Siguiente turno' }).click();
    await expect(page.getByText('Ronda 1 — Turno 2/2')).toBeVisible();

    await page.reload();
    await page.getByTestId('fichas-toggle').click();
    await expect(page.getByText('En escena (2)')).toBeVisible({ timeout: 10_000 });
    await page.getByTitle('Acciones del DM').hover();
    await page.getByTitle('Iniciativa').click();
    await expect(page.getByText('Ronda 1 — Turno 2/2')).toBeVisible();
    await expect(page.locator('input[aria-label^="Iniciativa de"]').first()).toHaveValue(/^[1-6]$/);
    await expect(page.locator('input[aria-label^="Iniciativa de"]').nth(1)).toHaveValue('');
  });

  test('I5: ajustar PV persiste current_pv via API', async ({ page, campaign, request }) => {
    const scene = await createScene(request, campaign.id, 'Escena HP');
    const aria = await createCharacter(request, campaign.id, { name: 'Aria', max_pv: 13, max_pm: 8 });
    const borin = await createCharacter(request, campaign.id, { name: 'Borin' });

    await openWithTwoCombatants(page, campaign.id, scene.id, request, aria, borin);

    const putPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/characters/') &&
        res.request().method() === 'PUT' &&
        res.status() === 200,
      { timeout: 10_000 },
    );

    await page.getByRole('button', { name: 'Restar PV a Aria' }).click();

    const res = await putPromise;
    const body = await res.json();
    expect(body.current_pv).toBe(body.max_pv - 1);

    const stored = await request.get(`${BACKEND_URL}/api/campaigns/${campaign.id}/characters/${body.id}`);
    expect((await stored.json()).current_pv).toBe(body.max_pv - 1);
  });

  test('I7: jugador tira iniciativa desde su POV y entra a la lista del DM', async ({
    page,
    campaign,
    request,
    browser,
  }) => {
    const scene = await createScene(request, campaign.id, 'Escena POV');
    const aria = await createCharacter(request, campaign.id, { name: 'Aria' });
    const borin = await createCharacter(request, campaign.id, { name: 'Borin' });
    await seedTokens(request, campaign.id, scene.id, [
      { entityType: 'character', entityId: aria.id, x: 0, z: 0 },
      { entityType: 'character', entityId: borin.id, x: 1, z: 1 },
    ]);
    await updateScene(request, campaign.id, scene.id, { status: 'active' });
    const code = await generateInviteCode(request, campaign.id);

    await openWithTwoCombatants(page, campaign.id, scene.id, request, aria, borin);
    await expect(page.getByText('En espera')).toHaveCount(2);

    const pctx = await browser.newContext();
    const player = await pctx.newPage();
    await player.goto(`/campaigns/join/${code}`);
    await player.getByRole('button', { name: /Aria/ }).click();
    await expect(player.getByTestId('initiative-prompt')).toBeVisible({ timeout: 10_000 });
    const playerTray = player.getByTestId('dice-tray');
    await expect(playerTray).toBeVisible();
    await expect(playerTray.getByText('d6 ×1')).toBeVisible();
    await expect(playerTray.getByRole('button', { name: 'd20' })).toHaveCount(0);

    const [resp] = await Promise.all([
      player.waitForResponse(
        (r) => r.url().includes('/initiative-roll') && r.request().method() === 'POST',
      ),
      playerTray.getByTestId('initiative-dice-roll').click(),
    ]);
    const body = await resp.json();
    const ariaCc = body.combatants.find((c: { entity_id: string }) => c.entity_id === aria.id);
    expect(ariaCc.initiative).toBeGreaterThanOrEqual(1);
    expect(ariaCc.initiative).toBeLessThanOrEqual(6);

    await expect(player.getByTestId('initiative-prompt')).toHaveCount(0, { timeout: 10_000 });
    await pctx.close();

    // La lista del DM se actualiza sola (poll 2s): Aria tiró, Borin sigue esperando.
    await expect(page.getByText('En espera')).toHaveCount(1, { timeout: 10_000 });
    await expect(page.locator('input[aria-label^="Iniciativa de"]').first()).toHaveValue(/^[1-6]$/);

    const combat = await (
      await request.get(`${BACKEND_URL}/api/campaigns/${campaign.id}/scenes/${scene.id}/combat`)
    ).json();
    const stored = combat.combatants.find((c: { entity_id: string }) => c.entity_id === aria.id);
    expect(stored.initiative).toBe(ariaCc.initiative);
    expect(stored.pending_roll).toBe(0);
  });

  test('I8: cola — dos jugadores tiran a la vez y reciben seqs distintos', async ({
    page,
    campaign,
    request,
    browser,
  }) => {
    const scene = await createScene(request, campaign.id, 'Escena Cola');
    const aria = await createCharacter(request, campaign.id, { name: 'Aria' });
    const borin = await createCharacter(request, campaign.id, { name: 'Borin' });
    await seedTokens(request, campaign.id, scene.id, [
      { entityType: 'character', entityId: aria.id, x: 0, z: 0 },
      { entityType: 'character', entityId: borin.id, x: 1, z: 1 },
    ]);
    await updateScene(request, campaign.id, scene.id, { status: 'active' });
    const code = await generateInviteCode(request, campaign.id);

    await openWithTwoCombatants(page, campaign.id, scene.id, request, aria, borin);

    const pctxA = await browser.newContext();
    const pctxB = await browser.newContext();
    const pA = await pctxA.newPage();
    const pB = await pctxB.newPage();
    await pA.goto(`/campaigns/join/${code}`);
    await pA.getByRole('button', { name: /Aria/ }).click();
    await pB.goto(`/campaigns/join/${code}`);
    await pB.getByRole('button', { name: /Borin/ }).click();
    await expect(pA.getByTestId('initiative-prompt')).toBeVisible({ timeout: 10_000 });
    await expect(pB.getByTestId('initiative-prompt')).toBeVisible();

    const waitA = pA.waitForResponse(
      (r) => r.url().includes('/initiative-roll') && r.request().method() === 'POST',
    );
    const waitB = pB.waitForResponse(
      (r) => r.url().includes('/initiative-roll') && r.request().method() === 'POST',
    );
    await expect(pA.getByTestId('dice-tray')).toBeVisible();
    await expect(pB.getByTestId('dice-tray')).toBeVisible();
    await Promise.all([
      pA.getByTestId('initiative-dice-roll').click(),
      pB.getByTestId('initiative-dice-roll').click(),
    ]);
    const [ra] = await Promise.all([waitA, waitB]);
    expect(ra.status()).toBe(200);

    const combat = await (
      await request.get(`${BACKEND_URL}/api/campaigns/${campaign.id}/scenes/${scene.id}/combat`)
    ).json();
    const seqs = combat.combatants.map((c: { roll_seq: number }) => c.roll_seq).sort();
    expect(seqs).toEqual([1, 2]);
    expect(combat.combatants.every((c: { initiative: number | null }) => c.initiative !== null)).toBe(true);
    await pctxA.close();
    await pctxB.close();
  });

  test('I9: copias tienen PV independiente, orden accesible y se pueden quitar', async ({
    page,
    campaign,
    request,
  }) => {
    const scene = await createScene(request, campaign.id, 'Escena Copias DM');
    const aria = await createCharacter(request, campaign.id, {
      name: 'Aria',
      max_pv: 13,
      max_pm: 8,
    });
    const borin = await createCharacter(request, campaign.id, { name: 'Borin' });

    await openWithTwoCombatants(page, campaign.id, scene.id, request, aria, borin);
    await page.getByRole('checkbox', { name: 'Agregar Aria' }).check();
    await page.getByRole('spinbutton', { name: 'Cantidad de Aria' }).fill('2');
    await page.getByRole('checkbox', { name: 'Agregar Borin' }).check();
    await page.getByRole('button', { name: 'Agregar (3)' }).click();

    const rows = page.getByTestId('combatant-row');
    await expect(rows).toHaveCount(5);
    await expect(page.getByText('Aria-2', { exact: true })).toBeVisible();
    await expect(page.getByText('Aria-3', { exact: true })).toBeVisible();
    await expect(page.getByText('Borin-2', { exact: true })).toBeVisible();

    const patchResponse = page.waitForResponse(
      (response) =>
        response.url().includes('/combatants/') &&
        response.request().method() === 'PATCH',
    );
    await page.getByRole('button', { name: 'Restar PV a Aria-2' }).click();
    await patchResponse;

    const source = await request.get(
      `${BACKEND_URL}/api/campaigns/${campaign.id}/characters/${aria.id}`,
    );
    expect((await source.json()).current_pv).toBe(aria.current_pv);

    const orderResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith('/order') &&
        response.request().method() === 'PUT',
    );
    await page.getByRole('button', { name: 'Mover Aria-3 arriba' }).click();
    await orderResponse;
    await expect(rows.nth(2).getByText('Aria-3', { exact: true })).toBeVisible();

    await page.getByRole('checkbox', { name: 'Seleccionar Aria-2' }).check();
    await page.getByRole('button', { name: 'Quitar (1)' }).click();
    await expect(page.getByText('Aria-2', { exact: true })).toHaveCount(0);
    await expect(rows).toHaveCount(4);
  });

  test('I10: un jugador puede tirar por cada copia de su personaje', async ({
    page,
    campaign,
    request,
    browser,
  }) => {
    const scene = await createScene(request, campaign.id, 'Escena Copias POV');
    const aria = await createCharacter(request, campaign.id, { name: 'Aria' });
    const borin = await createCharacter(request, campaign.id, { name: 'Borin' });
    await seedTokens(request, campaign.id, scene.id, [
      { entityType: 'character', entityId: aria.id, x: 0, z: 0 },
      { entityType: 'character', entityId: borin.id, x: 1, z: 1 },
    ]);
    await updateScene(request, campaign.id, scene.id, { status: 'active' });
    const code = await generateInviteCode(request, campaign.id);

    await openWithTwoCombatants(page, campaign.id, scene.id, request, aria, borin);
    await page.getByRole('checkbox', { name: 'Agregar Aria' }).check();
    await page.getByRole('spinbutton', { name: 'Cantidad de Aria' }).fill('2');
    await page.getByRole('button', { name: 'Agregar (2)' }).click();

    const playerContext = await browser.newContext();
    const player = await playerContext.newPage();
    await player.goto(`/campaigns/join/${code}`);
    await player.getByRole('button', { name: /Aria/ }).click();
    await expect(player.getByTestId('initiative-prompt')).toHaveCount(3, {
      timeout: 10_000,
    });
    await expect(player.getByTestId('dice-tray')).toBeVisible();
    await rollInitiativeDice(player);
    await expect(player.getByTestId('initiative-prompt')).toHaveCount(2);
    await expect(player.getByTestId('dice-tray')).toBeVisible();
    await rollInitiativeDice(player);
    await expect(player.getByTestId('initiative-prompt')).toHaveCount(1);
    await expect(player.getByTestId('dice-tray')).toBeVisible();
    await rollInitiativeDice(player);
    await expect(player.getByTestId('initiative-prompt')).toHaveCount(0);
    await playerContext.close();
  });

  test('I11: el indicador acompaña al turno activo y persiste al cerrar el HUD', async ({
    page,
    campaign,
    request,
  }) => {
    const scene = await createScene(request, campaign.id, 'Escena Indicador');
    await uploadBackground(request, campaign.id, scene.id, {
      name: 'map.png',
      mimeType: 'image/png',
      buffer: PNG_1PX,
    });
    await updateScene(request, campaign.id, scene.id, {
      status: 'active',
    });
    const aria = await createCharacter(request, campaign.id, { name: 'Aria' });
    const borin = await createCharacter(request, campaign.id, { name: 'Borin' });
    await openWithTwoCombatants(page, campaign.id, scene.id, request, aria, borin);

    await page.getByTitle('Tirar d6').first().click();
    await rollInitiativeDice(page);
    await expect(page.getByTestId('active-turn-indicator')).toHaveCount(0);
    await page.getByTitle('Tirar d6').last().click();
    await rollInitiativeDice(page);

    const marker = page.getByTestId('active-turn-indicator');
    await expect(marker).toBeVisible({ timeout: 10_000 });
    const panel = page.getByTestId('hud-initiative');
    await panel.getByRole('button', { name: 'Cerrar' }).click();
    await expect(panel).toHaveCount(0);
    await expect(marker).toBeVisible();
  });

  test('I13: el POV ve el turno activo remarcado y recibe el aviso "es tu turno"', async ({
    page,
    campaign,
    request,
    browser,
  }) => {
    const scene = await createScene(request, campaign.id, 'Escena Turno POV');
    await uploadBackground(request, campaign.id, scene.id, {
      name: 'map.png',
      mimeType: 'image/png',
      buffer: PNG_1PX,
    });
    await updateScene(request, campaign.id, scene.id, { status: 'active' });
    const aria = await createCharacter(request, campaign.id, { name: 'Aria' });
    const borin = await createCharacter(request, campaign.id, { name: 'Borin' });
    const code = await generateInviteCode(request, campaign.id);

    await openEmptyCombat(page, campaign.id, scene.id, request, aria, borin);
    // Solo Aria pelea: cuando tire su iniciativa queda sola y en turno (determinista).
    await page.getByRole('checkbox', { name: 'Agregar Aria' }).check();
    await page.getByRole('button', { name: 'Agregar (1)' }).click();
    await expect(page.getByTestId('combatant-row')).toHaveCount(1);

    const playerContext = await browser.newContext();
    const player = await playerContext.newPage();
    await player.goto(`/campaigns/join/${code}`);
    await player.getByRole('button', { name: /Aria/ }).click();
    await expect(player.getByTestId('initiative-prompt')).toHaveCount(1, {
      timeout: 10_000,
    });
    await rollInitiativeDice(player);
    await expect(player.getByTestId('initiative-prompt')).toHaveCount(0);

    // El POV marca la ficha en turno (mismo remarcado que el DM) y avisa al jugador.
    await expect(player.getByTestId('active-turn-indicator')).toBeVisible({
      timeout: 10_000,
    });
    await expect(player.getByTestId('pv-my-turn-banner')).toBeVisible();

    await playerContext.close();
  });

  test('I14: el dado de una fila tira por todos los combatientes marcados', async ({
    page,
    campaign,
    request,
  }) => {
    const scene = await createScene(request, campaign.id, 'Escena Dado Fila');
    const aria = await createCharacter(request, campaign.id, { name: 'Aria' });
    const borin = await createCharacter(request, campaign.id, { name: 'Borin' });

    await openWithTwoCombatants(page, campaign.id, scene.id, request, aria, borin);

    // Con ambos marcados, el dado de UNA sola fila tira la selección completa.
    await page.getByRole('checkbox', { name: 'Seleccionar Aria' }).check();
    await page.getByRole('checkbox', { name: 'Seleccionar Borin' }).check();

    const rollResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith('/combatants') &&
        response.request().method() === 'POST',
    );
    await page.getByTitle('Tirar d6').first().click();
    const tray = page.getByTestId('dice-tray');
    await expect(tray).toBeVisible({ timeout: 10_000 });
    await expect(tray.getByText('d6 ×2')).toBeVisible();
    await rollInitiativeDice(page);
    const rolled = await rollResponse;
    expect(rolled.status()).toBe(200);

    const body = await rolled.json();
    const roster = body.combatants.filter(
      (combatant: { entity_id: string }) =>
        combatant.entity_id === aria.id || combatant.entity_id === borin.id,
    );
    expect(roster).toHaveLength(2);
    expect(roster.every(
      (combatant: { initiative: number | null }) =>
        combatant.initiative !== null &&
        combatant.initiative >= 1 &&
        combatant.initiative <= 6,
    )).toBe(true);
  });
});