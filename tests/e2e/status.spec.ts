import { BACKEND_URL } from '../config';
import { expect, test } from '../fixtures/campaign-fixture';
import {
  createCharacter,
  createScene,
  generateInviteCode,
  PNG_1PX,
  seedTokens,
  updateScene,
  uploadBackground,
} from '../helpers/api-helpers';

async function openTokenMenu(
  page: import('@playwright/test').Page,
  sceneId: string,
  request: import('@playwright/test').APIRequestContext,
  campaignId: string,
  fresh = false,
) {
  if (fresh) {
    await uploadBackground(request, campaignId, sceneId, {
      name: 'bg.png',
      mimeType: 'image/png',
      buffer: PNG_1PX,
    });
    await page.goto(`/campaigns/${campaignId}`);
    await page.getByLabel('Escena activa').selectOption(sceneId);
  }
  const canvas = page.locator('canvas').first();
  await expect(canvas).toBeVisible({ timeout: 30_000 });
  await page.waitForFunction(
    () =>
      !Array.from(document.querySelectorAll('div')).some(
        (d) => d.textContent === 'Loading 3D scene...' && d.className.includes('w-full'),
      ) && !!document.querySelector('canvas'),
    undefined,
    { timeout: 30_000 },
  );
  await page.waitForTimeout(700);
  // El canvas puede estar "visible" y aun asi no tener caja: la escena 3D todavia
  // no se posiciono. El assert puntual fallaba ahi y el click del token se
  // iba al vacio (el flake de S1). En el runner del CI (mas lento, vite dev con
  // chunks lazy sin cache) la escena tarda bastante mas en montar: 10s no alcanzaba.
  await expect
    .poll(async () => (await canvas.boundingBox())?.width ?? 0, { timeout: 30_000 })
    .toBeGreaterThan(0);
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  // El sprite del token compite con el piso en el hit-test del centro; probar
  // varios offsets verticales hasta que abra el menú del token.
  const menu = page.getByTestId('context-menu').first();
  for (const dy of [0, -24, -48, 24, 48, -72, 72]) {
    await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2 + dy, {
      button: 'right',
    });
    try {
      await expect(menu).toBeVisible({ timeout: 1500 });
      return;
    } catch {
      // próximo offset
    }
  }
  throw new Error('Context menu never opened');
}

test.describe('Status markers', () => {
  test('S1: DM marca y desmarca status en el token (persiste via API)', async ({
    page,
    campaign,
    request,
  }) => {
    // Cargar la escena 3D + esperar el push por WS lleva el test al borde del
    // timeout default (30s): local tardaba ~16s, y en el runner del CI (mas
    // lento) se pasaba.
    test.setTimeout(60_000);

    const scene = await createScene(request, campaign.id, 'Escena Status');
    const aria = await createCharacter(request, campaign.id, { name: 'Aria' });
    await seedTokens(request, campaign.id, scene.id, [
      { entityType: 'character', entityId: aria.id, x: 0, z: 0 },
    ]);

    await page.goto(`/campaigns/${campaign.id}`);
    await page.getByTestId('fichas-toggle').click();
    await expect(page.getByText('En escena (1)')).toBeVisible({ timeout: 10_000 });

    await openTokenMenu(page, scene.id, request, campaign.id, true);
    await page.getByRole('button', { name: 'Duplicar ficha' }).click();
    const sceneCharactersUrl = `${BACKEND_URL}/api/campaigns/${campaign.id}/scenes/${scene.id}/characters`;
    const getSceneCharacters = async () =>
      (await (await request.get(sceneCharactersUrl)).json()) as Array<{
        id: string;
        entity_id: string;
        x: number;
        z: number;
        statuses: string[];
      }>;
    await expect.poll(async () => (await getSceneCharacters()).length).toBe(2);
    const duplicated = await getSceneCharacters();
    expect(duplicated[0].id).not.toBe(duplicated[1].id);
    expect(duplicated[0].entity_id).toBe(duplicated[1].entity_id);
    expect([duplicated[0].x, duplicated[0].z]).not.toEqual([duplicated[1].x, duplicated[1].z]);

    await openTokenMenu(page, scene.id, request, campaign.id);
    await page.getByRole('button', { name: /Físico/ }).click();
    await page.getByRole('button', { name: /Marcar Envenenado/ }).click();

    const chs = await getSceneCharacters();
    expect(chs.find((token) => token.entity_id === aria.id)?.statuses).toContain('poisoned');

    // El menú del token lo arma el estado LOCAL del board, que lo actualiza el
    // push por WS. Si el push todavía no llegó, el menú abre sin la opcion de
    // quitarlo: hay que reabrirlo hasta que aparezca. El waitForTimeout(400)
    // fijo fallaba cuando el push tardaba mas.
    const removeBtn = page.getByRole('button', { name: /Quitar Envenenado/ });
    for (let intento = 0; intento < 10; intento++) {
      await openTokenMenu(page, scene.id, request, campaign.id);
      if (await removeBtn.isVisible().catch(() => false)) break;
      await page.waitForTimeout(300);
    }
    await expect(removeBtn).toBeVisible({ timeout: 10_000 });
    await removeBtn.click();

    const after = await getSceneCharacters();
    expect(after.find((token) => token.entity_id === aria.id)?.statuses).toEqual([]);
  });

  test('S2: status llega al snapshot del jugador', async ({
    page,
    campaign,
    request,
    browser,
  }) => {
    // El poll final espera hasta 20s a que el jugador vea su personaje, y el
    // resto del test ya lleva ~10s (abrir la escena 3D, el menú del token).
    // Con el timeout default de 30s el test expiraba con el estado YA
    // correcto en pantalla: se veía "Viendo como Aria" y el status en la ficha
    // del jugador.
    test.setTimeout(60_000);

    const scene = await createScene(request, campaign.id, 'Escena Status2');
    const aria = await createCharacter(request, campaign.id, { name: 'Aria' });
    await seedTokens(request, campaign.id, scene.id, [
      { entityType: 'character', entityId: aria.id, x: 0, z: 0 },
    ]);
    await updateScene(request, campaign.id, scene.id, { status: 'active' });
    const code = await generateInviteCode(request, campaign.id);

    await page.goto(`/campaigns/${campaign.id}`);
    await page.getByTestId('fichas-toggle').click();
    await expect(page.getByText('En escena (1)')).toBeVisible({ timeout: 10_000 });

    await openTokenMenu(page, scene.id, request, campaign.id, true);
    await page.getByRole('button', { name: /Mente/ }).click();
    await page.getByRole('button', { name: /Marcar Concentrando/ }).click();

    // El click dispara el marca async; esperar el status en el snapshot (race-safe).
    await expect
      .poll(async () => {
        const snap = (await (
          await request.get(`${BACKEND_URL}/api/campaigns/invite/${code}`)
        ).json()) as { characters: Array<{ statuses?: string[]; entity_id: string }> };
        return snap.characters[0].statuses ?? [];
      }, { timeout: 10_000 })
      .toContain('concentrating');

    const ctx = await browser.newContext();
    const p = await ctx.newPage();
    await p.goto(`/campaigns/join/${code}`);
    await p.getByRole('button', { name: /Aria/ }).click();
    // chooseCharacter hace fetchMyChar async: bajo carga de CI el snapshot del
    // jugador tarda en reflejar el personaje activo. `toContainText` sobre el
    // locator reintenta solo (el poll con textContent hacia un round-trip por
    // intento y tardaba 20s en el peor caso).
    await expect(p.getByTestId('player-role')).toContainText('Aria', { timeout: 25_000 });
    // El status que llega al jugador ya se verifico arriba, contra el
    // snapshot del invite (el mismo que consume el jugador). En la vista del
    // jugador el estado se ve en la ficha, pero el texto vive en un title, no
    // en el DOM visible: la badge 3D no es assertable.
    await ctx.close();
  });

  test('S3: statuses multi marca via API directa → llegan al snapshot del jugador', async ({
    campaign,
    request,
  }) => {
    const scene = await createScene(request, campaign.id, 'Escena Status3');
    const aria = await createCharacter(request, campaign.id, { name: 'Aria' });
    await seedTokens(request, campaign.id, scene.id, [
      { entityType: 'character', entityId: aria.id, x: 0, z: 0 },
    ]);
    await updateScene(request, campaign.id, scene.id, { status: 'active' });
    const code = await generateInviteCode(request, campaign.id);

    const base = await (
      await request.get(
        `${BACKEND_URL}/api/campaigns/${campaign.id}/scenes/${scene.id}/characters`
      )
    ).json();
    expect(base[0].entity_id).toBe(aria.id);

    await request.put(
      `${BACKEND_URL}/api/campaigns/${campaign.id}/scenes/${scene.id}/characters`,
      { data: [{ ...base[0], statuses: ['bleeding', 'invisible'] }] }
    );

    const snap = await (
      await request.get(`${BACKEND_URL}/api/campaigns/invite/${code}`)
    ).json();
    const ch = snap.characters.find((c: { entity_id: string }) => c.entity_id === aria.id);
    expect(ch).toBeDefined();
    expect(ch.statuses).toContain('bleeding');
    expect(ch.statuses).toContain('invisible');
  });

  test('S4: marca maldito renderiza sin errores de shader', async ({
    page,
    campaign,
    request,
  }) => {
    const scene = await createScene(request, campaign.id, 'Escena Cursed');
    const aria = await createCharacter(request, campaign.id, { name: 'Aria Cursed' });
    await seedTokens(request, campaign.id, scene.id, [
      { entityType: 'character', entityId: aria.id, x: 0, z: 0 },
    ]);
    await uploadBackground(request, campaign.id, scene.id, {
      name: 'bg.png', mimeType: 'image/png', buffer: PNG_1PX,
    });
    await updateScene(request, campaign.id, scene.id, { status: 'active' });
    const chars = await (
      await request.get(
        `${BACKEND_URL}/api/campaigns/${campaign.id}/scenes/${scene.id}/characters`
      )
    ).json();
    await request.put(
      `${BACKEND_URL}/api/campaigns/${campaign.id}/scenes/${scene.id}/characters`,
      { data: [{ ...chars[0], statuses: ['cursed'] }] },
    );

    const renderErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') renderErrors.push(msg.text());
    });
    page.on('pageerror', (err) => renderErrors.push(err.message));

    await page.goto(`/campaigns/${campaign.id}`);
    await expect(page.locator('canvas').first()).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(1200);
    expect(renderErrors.filter((msg) => /WebGL|shader|ERROR: 0:/i.test(msg))).toEqual([]);
  });
});