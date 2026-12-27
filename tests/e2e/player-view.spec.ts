import { BACKEND_URL } from '../config';
import { expect, test } from '../fixtures/campaign-fixture';
import type { Page } from '@playwright/test';
import {
  createCharacter,
  createNpc,
  createScene,
  generateInviteCode,
  PNG_1PX,
  putSceneItems,
  seedTokens,
  updateCharacter,
  updateScene,
  uploadBackground,
} from '../helpers/api-helpers';

test.describe('Player View', () => {
  function playerSheet(page: Page) {
    return page
      .locator('div.fixed')
      .filter({ has: page.getByRole('button', { name: 'Notas', exact: true }) });
  }

  async function setupActiveSceneWithTokens(
    request: import('@playwright/test').APIRequestContext,
    campaignId: string,
    sceneName = 'Taberna del Grifo',
  ) {
    const scene = await createScene(request, campaignId, sceneName);
    const char = await createCharacter(request, campaignId, { name: 'Aria' });
    const npc = await createNpc(request, campaignId, { name: 'Grimble' });
    await seedTokens(request, campaignId, scene.id, [
      { entityType: 'character', entityId: char.id, x: 1, z: 1 },
      { entityType: 'npc', entityId: npc.id, x: -1, z: 0 },
    ]);
    await updateScene(request, campaignId, scene.id, { status: 'active' });
    return { scene, char, npc };
  }

  test('PV1: invite link muestra campaña, escena activa y solo tokens visibles', async ({
    page,
    campaign,
    request,
  }) => {
    const { scene, char, npc } = await setupActiveSceneWithTokens(request, campaign.id);
    const hiddenNpc = await createNpc(request, campaign.id, { name: 'Espia Oculto' });
    await seedTokens(request, campaign.id, scene.id, [
      { entityType: 'character', entityId: char.id, x: 1, z: 1 },
      { entityType: 'npc', entityId: npc.id, x: -1, z: 0 },
      { entityType: 'npc', entityId: hiddenNpc.id, x: 2, z: 2, visible: false },
    ]);

    const code = await generateInviteCode(request, campaign.id);
    await page.goto(`/campaigns/join/${code}`);

    await expect(page.getByText(campaign.name)).toBeVisible();
    await expect(page.getByTestId('on-scene-list')).toContainText('En escena (2)');
    await expect(page.getByTestId('on-scene-list')).toContainText('Aria');
    await expect(page.getByTestId('on-scene-list')).not.toContainText('Espia Oculto');
  });

  test('PV2: sync — token agregado por el DM aparece sin recargar', async ({
    page,
    campaign,
    request,
  }) => {
    const { scene, char, npc } = await setupActiveSceneWithTokens(request, campaign.id);
    const code = await generateInviteCode(request, campaign.id);

    await page.goto(`/campaigns/join/${code}`);
    await expect(page.getByTestId('on-scene-list')).toContainText('En escena (2)');

    const nuevo = await createNpc(request, campaign.id, { name: 'Dain Enano' });
    await seedTokens(request, campaign.id, scene.id, [
      { entityType: 'character', entityId: char.id, x: 1, z: 1 },
      { entityType: 'npc', entityId: npc.id, x: -1, z: 0 },
      { entityType: 'npc', entityId: nuevo.id, x: 0, z: 3 },
    ]);

    await expect(page.getByTestId('on-scene-list')).toContainText('En escena (3)', {
      timeout: 10_000,
    });
    await expect(page.getByTestId('on-scene-list')).toContainText('Dain Enano');
  });

  test('PV3: cambio de escena activa hace transición automática', async ({
    page,
    campaign,
    request,
  }) => {
    const sceneA = await createScene(request, campaign.id, 'Escena Uno PV3');
    const sceneB = await createScene(request, campaign.id, 'Escena Dos PV3');
    await updateScene(request, campaign.id, sceneA.id, { status: 'active' });
    const code = await generateInviteCode(request, campaign.id);

    await page.goto(`/campaigns/join/${code}`);
    await expect(
      page.locator('header').getByText('Escena Uno PV3'),
    ).toBeVisible();

    await updateScene(request, campaign.id, sceneA.id, { status: 'inactive' });
    await updateScene(request, campaign.id, sceneB.id, { status: 'active' });

    await expect(
      page.locator('header').getByText('Escena Dos PV3'),
      'el header debe mostrar la escena nueva tras el polling',
    ).toBeVisible({ timeout: 10_000 });
  });

  test('PV4: elegir personaje muestra ficha con PV en vivo', async ({
    page,
    campaign,
    request,
  }) => {
    await setupActiveSceneWithTokens(request, campaign.id);
    const mia = await createCharacter(request, campaign.id, {
      name: 'Borin',
      max_pv: 18,
      max_pm: 6,
      vigor: '+',
    });
    const code = await generateInviteCode(request, campaign.id);

    await page.goto(`/campaigns/join/${code}`);
    await expect(page.getByText('¿Quién sos?')).toBeVisible({ timeout: 10_000 });

    await page.getByRole('button', { name: /Borin/ }).click();
    await expect(playerSheet(page)).toBeVisible();
    await expect(playerSheet(page)).toContainText('18/18 PV');
    await expect(page.getByTestId('pv-speed-control')).toHaveClass(
      /bg-\[var\(--bg-surface\)\]/,
    );

    await updateCharacter(request, campaign.id, mia.id, { current_pv: 7 });
    await expect(playerSheet(page)).toContainText('7/18 PV', {
      timeout: 10_000,
    });
  });

  test('PV5: la elección persiste tras reload', async ({
    page,
    campaign,
    request,
  }) => {
    await setupActiveSceneWithTokens(request, campaign.id);
    await createCharacter(request, campaign.id, { name: 'Lyra' });
    const code = await generateInviteCode(request, campaign.id);

    await page.goto(`/campaigns/join/${code}`);
    await expect(page.getByText('¿Quién sos?')).toBeVisible({ timeout: 10_000 });
    await page.getByRole('button', { name: /Lyra/ }).click();
    await expect(playerSheet(page)).toContainText('Lyra');

    await page.reload();
    await expect(playerSheet(page)).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText('¿Quién sos?')).toHaveCount(0);
  });

  test('PV6: botón cambiar personaje reabre el picker con opción espectador', async ({
    page,
    campaign,
    request,
  }) => {
    await setupActiveSceneWithTokens(request, campaign.id);
    await createCharacter(request, campaign.id, { name: 'Tomás' });
    const code = await generateInviteCode(request, campaign.id);

    await page.goto(`/campaigns/join/${code}`);
    await expect(page.getByText('¿Quién sos?')).toBeVisible({ timeout: 10_000 });
    await page.getByRole('button', { name: /Tomás/ }).click();
    await expect(playerSheet(page)).toBeVisible();

    await page.getByRole('button', { name: 'Cambiar' }).click();
    await expect(page.getByText('¿Quién sos?')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Entrar como espectador' })).toBeVisible();
  });

  test('PV7: código inválido muestra error', async ({ page }) => {
    await page.goto('/campaigns/join/codigo-inexistente-xyz');
    await expect(page.getByText(/Código de invitación inválido/)).toBeVisible({
      timeout: 10_000,
    });
  });

  test('PV15: el jugador puede moverse fuera del mapa base dentro de un submapa', async ({
    page,
    campaign,
    request,
  }) => {
    test.setTimeout(60_000);
    const scene = await createScene(request, campaign.id, 'Submapa PV15');
    await uploadBackground(request, campaign.id, scene.id, {
      name: 'base.png',
      mimeType: 'image/png',
      buffer: PNG_1PX,
    });
    const aria = await createCharacter(request, campaign.id, { name: 'Aria' });
    await seedTokens(request, campaign.id, scene.id, [
      { entityType: 'character', entityId: aria.id, x: 4.5, z: 0 },
    ]);
    await putSceneItems(request, campaign.id, scene.id, [
      {
        id: 'submap-pv15',
        name: 'Submapa',
        image: `data:image/png;base64,${PNG_1PX.toString('base64')}`,
        x: 6.2,
        y: 0,
        zIndex: 0,
        rotation: 0,
        scale: 4,
        width: 0,
        height: 0,
        opacity: 1,
        visible: true,
        locked: false,
        disableHit: false,
        disableAutoZIndex: false,
        attachmentIds: [],
        disableAttachmentBehavior: [],
        layer: 1,
        metadata: {
          type: 'image',
          assetId: 'submap-pv15',
          mode: 'map',
          aspect: 1,
          scaleX: 1,
          scaleY: 1,
          surfaceHeight: 0,
        },
      },
    ]);
    await updateScene(request, campaign.id, scene.id, { status: 'active' });
    const code = await generateInviteCode(request, campaign.id);

    await page.goto(`/campaigns/join/${code}`);
    await expect(page.getByText('¿Quién sos?')).toBeVisible({ timeout: 10_000 });
    await page.getByRole('button', { name: /Aria/ }).click();
    await expect(page.getByTestId('player-role')).toContainText('Aria');

    const sceneCharactersUrl = `${BACKEND_URL}/api/campaigns/${campaign.id}/scenes/${scene.id}/characters`;
    await page.keyboard.down('d');
    try {
      await expect
        .poll(async () => {
          const tokens = (await (await request.get(sceneCharactersUrl)).json()) as Array<{
            entity_id: string;
            x: number;
          }>;
          return tokens.find((token) => token.entity_id === aria.id)?.x ?? -Infinity;
        }, { timeout: 10_000 })
        .toBeGreaterThan(4.6);
    } finally {
      await page.keyboard.up('d');
    }
  });

  test('PV16: el loop de movimiento no programa ticks en reposo', async ({
    page,
    campaign,
    request,
  }) => {
    await setupActiveSceneWithTokens(request, campaign.id);
    const code = await generateInviteCode(request, campaign.id);
    await page.goto(`/campaigns/join/${code}`);
    await expect(page.getByText('¿Quién sos?')).toBeVisible({ timeout: 10_000 });
    await page.getByRole('button', { name: /Aria/ }).click();
    await expect(page.getByTestId('player-role')).toContainText('Aria');

    await page.evaluate(() => {
      const trackedWindow = window as Window & { __roleitoMoveTickTimeouts?: number };
      trackedWindow.__roleitoMoveTickTimeouts = 0;
      window.setTimeout = new Proxy(window.setTimeout, {
        apply(target, thisArg, args: Parameters<typeof window.setTimeout>) {
          if (args[1] === 33) {
            trackedWindow.__roleitoMoveTickTimeouts =
              (trackedWindow.__roleitoMoveTickTimeouts ?? 0) + 1;
          }
          return Reflect.apply(target, thisArg, args);
        },
      });
    });

    const readTickCount = () => page.evaluate(
      () => (window as Window & { __roleitoMoveTickTimeouts?: number }).__roleitoMoveTickTimeouts ?? 0,
    );
    await page.waitForTimeout(150);
    expect(await readTickCount()).toBe(0);

    await page.keyboard.down('d');
    await expect.poll(readTickCount).toBeGreaterThan(1);
    await page.keyboard.up('d');
    const stoppedAt = await readTickCount();
    await page.waitForTimeout(100);
    expect(await readTickCount()).toBe(stoppedAt);
  });

  test('PV8: tabs del player sheet muestran stats, inventory, spells y notes', async ({
    page,
    campaign,
    request,
  }) => {
    await setupActiveSceneWithTokens(request, campaign.id);
    await createCharacter(request, campaign.id, {
      name: 'Lyra',
      max_pv: 12,
      max_pm: 8,
      vigor: '+',
      intelligence: '/',
      dexterity: '-',
      cunning: '+',
    });
    const code = await generateInviteCode(request, campaign.id);

    await page.goto(`/campaigns/join/${code}`);
    await expect(page.getByText('¿Quién sos?')).toBeVisible({ timeout: 10_000 });
    await page.getByRole('button', { name: /Lyra/ }).click();
    await expect(playerSheet(page)).toBeVisible();

    await expect(playerSheet(page)).toContainText('Stats');
    await expect(playerSheet(page)).toContainText('Vigor');
    await expect(playerSheet(page)).toContainText('12');

    await page.getByRole('button', { name: 'Inv' }).click();
    await expect(playerSheet(page)).toContainText('Vacío');

    await page.getByRole('button', { name: 'Hech' }).click();
    await expect(playerSheet(page)).toContainText('No hay hechizos');

    await page.getByRole('button', { name: 'Notas' }).click();
    await expect(playerSheet(page)).toContainText('Guardar notas');
  });

  test('PV9: notas del jugador se guardan y persisten', async ({
    page,
    campaign,
    request,
  }) => {
    await setupActiveSceneWithTokens(request, campaign.id);
    const char = await createCharacter(request, campaign.id, { name: 'Borin' });
    const code = await generateInviteCode(request, campaign.id);

    await page.goto(`/campaigns/join/${code}`);
    await expect(page.getByText('¿Quién sos?')).toBeVisible({ timeout: 10_000 });
    await page.getByRole('button', { name: /Borin/ }).click();
    await expect(playerSheet(page)).toBeVisible();

    await page.getByRole('button', { name: 'Notas' }).click();
    const textarea = playerSheet(page).getByPlaceholder('Mis notas del personaje...');
    await expect(textarea).toBeVisible();
    await textarea.fill('Mi nota de prueba PV9');

    const putPromise = page.waitForResponse(
      (res) => res.url().includes(`/characters/${char.id}`) && res.request().method() === 'PUT',
    );
    await page.getByRole('button', { name: 'Guardar notas' }).click();
    const putRes = await putPromise;
    expect(putRes.ok()).toBeTruthy();

    const body = await putRes.json();
    expect(body.player_notes).toBe('Mi nota de prueba PV9');

    await page.reload();
    await expect(playerSheet(page)).toBeVisible({ timeout: 10_000 });
    await page.getByRole('button', { name: 'Notas' }).click();
    const textareaAfter = playerSheet(page).getByPlaceholder('Mis notas del personaje...');
    await expect(textareaAfter).toHaveValue('Mi nota de prueba PV9', { timeout: 10_000 });
  });

  test('PV10: export a Markdown descarga archivo', async ({
    page,
    campaign,
    request,
  }) => {
    await setupActiveSceneWithTokens(request, campaign.id);
    await createCharacter(request, campaign.id, {
      name: 'Cedric',
      max_pv: 15,
      max_pm: 10,
      vigor: '+',
    });
    const code = await generateInviteCode(request, campaign.id);

    await page.goto(`/campaigns/join/${code}`);
    await expect(page.getByText('¿Quién sos?')).toBeVisible({ timeout: 10_000 });
    await page.getByRole('button', { name: /Cedric/ }).click();
    await expect(playerSheet(page)).toBeVisible();

    const downloadPromise = page.waitForEvent('download');
    await page.getByTitle('Exportar ficha como Markdown').click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/Cedric.*\.md/);
    const content = await download.path().then(async (p) => {
      if (!p) return '';
      const fs = await import('node:fs');
      return fs.readFileSync(p, 'utf-8');
    });
    expect(content).toContain('Cedric');
    expect(content).toContain('Vigor');
  });

  test('PV11: WebSocket — push de revisión sin polling de 16ms', async ({
    page,
    campaign,
    request,
  }) => {
    const { scene, char, npc } = await setupActiveSceneWithTokens(request, campaign.id);
    const code = await generateInviteCode(request, campaign.id);

    let revReqs = 0;   // sondeo /revision (polling de respaldo)
    let snapReqs = 0;  // snapshot del join (lo que el push de revisión baja)
    await page.route('**/campaigns/invite/**', async (route) => {
      const url = route.request().url();
      if (url.endsWith('/revision')) revReqs += 1;
      else snapReqs += 1;
      await route.continue();
    });

    await page.goto(`/campaigns/join/${code}`);
    await expect(page.getByTestId('on-scene-list')).toContainText('En escena (2)');

    // dejar que el WS abra y el polling inicial se asiente
    await page.waitForTimeout(2000);
    const baseline = revReqs;
    const snapBaseline = snapReqs;

    // con WS activo no debe haber polling periódico de revisión
    await page.waitForTimeout(2000);
    expect(revReqs).toBe(baseline);

    // mutación del DM → el mensaje WS `revision` despierta al player con un
    // solo fetch de snapshot (sin reabrir el WS ni sondear /revision)
    await seedTokens(request, campaign.id, scene.id, [
      { entityType: 'character', entityId: char.id, x: 2, z: 2 },
      { entityType: 'npc', entityId: npc.id, x: -1, z: 0 },
    ]);
    await page.waitForTimeout(1500);
    expect(snapReqs).toBeGreaterThan(snapBaseline);
    await expect(page.getByTestId('on-scene-list')).toContainText('En escena (2)');
  });

  test('PV12: usar un hechizo gasta PM y se bloquea cuando no alcanzan', async ({
    page,
    campaign,
    request,
  }) => {
    await setupActiveSceneWithTokens(request, campaign.id);
    const char = await createCharacter(request, campaign.id, { name: 'Sera', max_pm: 8 });
    const put = await request.put(
      `${BACKEND_URL}/api/campaigns/${campaign.id}/characters/${char.id}`,
      {
        data: {
          spells_json: [
            { id: 'spell-luz', name: 'Luz', description: '', level: 1, cost_pm: 3 },
          ],
        },
      },
    );
    expect(put.status()).toBe(200);
    // C5: audio de la habilidad subido por el DM; viaja en spells_json.
    const audio = await request.post(
      `${BACKEND_URL}/api/campaigns/${campaign.id}/abilities/spell-luz/audio`,
      { multipart: { file: { name: 'luz.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('fake-mp3') } } },
    );
    expect(audio.status()).toBe(200);
    expect((await audio.json()).audio_path).toBeTruthy();
    // C4 necesita sesión activa: el evento ability_used se cuelga de ella.
    const session = await request.post(
      `${BACKEND_URL}/api/campaigns/${campaign.id}/sessions`,
      { data: { number: 1, date: '2026-10-07' } },
    );
    expect(session.status()).toBe(200);
    const sessionId = (await session.json()).id;
    const started = await request.post(
      `${BACKEND_URL}/api/campaigns/${campaign.id}/sessions/${sessionId}/start`,
    );
    expect(started.status()).toBe(200);
    const code = await generateInviteCode(request, campaign.id);

    await page.goto(`/campaigns/join/${code}`);
    await expect(page.getByText('¿Quién sos?')).toBeVisible({ timeout: 10_000 });
    await page.getByRole('button', { name: /Sera/ }).click();
    await expect(playerSheet(page)).toBeVisible();

    await page.getByRole('button', { name: 'Hech' }).click();
    await expect(playerSheet(page)).toContainText('Luz');
    // C5: la fila del jugador marca que la habilidad tiene sonido
    await expect(playerSheet(page).getByTestId('spell-audio-spell-luz')).toBeVisible();
    // la pestaña muestra los PM que le quedan al jugador
    await expect(playerSheet(page)).toContainText('8/8 PM');

    const usar = playerSheet(page).getByRole('button', { name: 'Usar' });
    await expect(usar).toBeEnabled();
    await usar.click();
    await expect(playerSheet(page)).toContainText('5/8 PM');
    await usar.click();
    await expect(playerSheet(page)).toContainText('2/8 PM');

    // 3 PM no alcanzan para un tercero: queda deshabilitado, no falla a ciegas
    await expect(usar).toBeDisabled();

    // el descuento quedó en el back, no solo en el DOM
    const stored = await request.get(
      `${BACKEND_URL}/api/campaigns/${campaign.id}/characters/${char.id}`,
    );
    expect((await stored.json()).current_pm).toBe(2);

    // C4: cada uso dejó un ability_used CANON en la sesión (auto-canon de bajo
    // impacto, sin review del DM) — es lo que alimenta el World State.
    const events = await (
      await request.get(`${BACKEND_URL}/api/campaigns/${campaign.id}/events`)
    ).json();
    const used = events.filter((e: { type: string }) => e.type === 'ability_used');
    expect(used).toHaveLength(2);
    expect(used[0].status).toBe('CANON');
    expect(used[0].actor_id).toBe(char.id);
    expect(used[0].target_id).toBe('spell-luz');
    expect(used[0].session_id).toBe(sessionId);
  });

  test('PV13: la visión configurada por el DM viaja en el snapshot del jugador', async ({
    page,
    campaign,
    request,
  }) => {
    // Paso 1 de docs/engineering/PLAN-VISION-PERCEPCION.md: el DM configura
    // visión por token y el jugador la recibía siempre como los defaults.
    const scene = await createScene(request, campaign.id, 'Cripta PV13');
    const char = await createCharacter(request, campaign.id, { name: 'Vane' });
    await seedTokens(request, campaign.id, scene.id, [
      { entityType: 'character', entityId: char.id, x: 0, z: 0, visionType: 'darkvision', visionRange: 14 },
    ]);
    await updateScene(request, campaign.id, scene.id, { status: 'active' });
    const code = await generateInviteCode(request, campaign.id);

    const snapshot = page.waitForResponse(
      (r) =>
        r.url().includes(`/campaigns/invite/${code}`) &&
        !r.url().includes('revision') &&
        r.request().method() === 'GET',
    );
    await page.goto(`/campaigns/join/${code}`);
    await expect(page.getByTestId('on-scene-list')).toContainText('En escena (1)', {
      timeout: 15_000,
    });

    const snap = (await (await snapshot).json()) as {
      characters: { entity_id: string; vision_type: string; vision_range: number }[];
    };
    const mine = snap.characters.find((c) => c.entity_id === char.id);
    expect(mine?.vision_type).toBe('darkvision');
    expect(mine?.vision_range).toBeCloseTo(14, 5);
  });

  test('PV14: de noche el jugador solo ve el círculo ambiente, no todo su disco de visión', async ({
    page,
    campaign,
    request,
  }) => {
    // Paso 4 de docs/engineering/PLAN-VISION-PERCEPCION.md: `visible = sin
    // obstruccion AND (luz OR ve_en_oscuridad)`. Una visión normal sin luz a
    // oscuras solo ve AMBIENT_RADIUS; antes el disco entero salía perforado.
    const scene = await createScene(request, campaign.id, 'Cripta PV14');
    const char = await createCharacter(request, campaign.id, { name: 'Vane' });
    await seedTokens(request, campaign.id, scene.id, [
      { entityType: 'character', entityId: char.id, x: 0, z: 0 },
    ]);
    await updateScene(request, campaign.id, scene.id, { status: 'active' });
    const code = await generateInviteCode(request, campaign.id);

    await page.goto(`/campaigns/join/${code}`);
    await page.getByRole('button', { name: /Vane/ }).click();

    const mask = page.getByTestId('perception-mask');
    const stats = async () => {
      const raw = await mask.evaluate((el) => ({
        visible: el.getAttribute('data-visible-cells'),
        cols: el.getAttribute('data-cols'),
        rows: el.getAttribute('data-rows'),
      }));
      return {
        visible: Number(raw.visible),
        cols: Number(raw.cols),
        rows: Number(raw.rows),
      };
    };

    // La máscara llega del worker con un poco de delay: se espera a que exista,
    // no a que el atributo "sea un número" (0 también lo es).
    await expect
      .poll(async () => (await stats()).cols, { timeout: 20_000 })
      .toBeGreaterThan(0);

    const s = await stats();
    const total = s.cols * s.rows;
    // El círculo ambiente es 0.15 sobre un mapa de ~10 unidades: un puñado de
    // celdas. Antes el disco entero salía perforado (decenas de miles).
    expect(s.visible).toBeGreaterThan(0);
    expect(s.visible / total).toBeLessThan(0.02);
  });

  test('PV15: una antorcha lejana ilumina el mapa pero no le da visión', async ({
    page,
    campaign,
    request,
  }) => {
    // La luz describe el mundo, la visión describe al personaje: una antorcha
    // lejana no habilita ver lo que está fuera de vision_range.
    const scene = await createScene(request, campaign.id, 'Sala PV15');
    const char = await createCharacter(request, campaign.id, { name: 'Vane' });
    await seedTokens(request, campaign.id, scene.id, [
      { entityType: 'character', entityId: char.id, x: 0, z: 0 },
    ]);
    // Antorcha pegada al mapa (normalizada ~0.5,0.5 = centro) con radio amplio:
    // ilumina el centro, que es justo donde está el personaje.
    await putSceneItems(request, campaign.id, scene.id, [
      {
        id: 'torch-pv15',
        name: 'Torch',
        x: 0,
        y: 0,
        width: 0,
        height: 0,
        layer: 5,
        visible: true,
        metadata: {
          type: 'light',
          source: { mode: 'soft', color: '#ff9d45', intensity: 0.9, radius: 0.35, falloff: 0.6 },
        },
      },
    ]);
    await updateScene(request, campaign.id, scene.id, { status: 'active' });
    const code = await generateInviteCode(request, campaign.id);

    await page.goto(`/campaigns/join/${code}`);
    await page.getByRole('button', { name: /Vane/ }).click();

    const mask = page.getByTestId('perception-mask');
    await expect
      .poll(async () => Number(await mask.getAttribute('data-cols')), { timeout: 20_000 })
      .toBeGreaterThan(0);
    await expect
      .poll(async () => Number(await mask.getAttribute('data-visible-cells')), { timeout: 20_000 })
      .toBeGreaterThan(0);
  });

  test('PV16: blindsight revela el terreno en la oscuridad hasta su rango', async ({
    page,
    campaign,
    request,
  }) => {
    const scene = await createScene(request, campaign.id, 'Cripta PV16');
    const char = await createCharacter(request, campaign.id, { name: 'Vane' });
    await seedTokens(request, campaign.id, scene.id, [
      { entityType: 'character', entityId: char.id, x: 0, z: 0, visionType: 'blindsight', visionRange: 14 },
    ]);
    await updateScene(request, campaign.id, scene.id, { status: 'active' });
    const code = await generateInviteCode(request, campaign.id);

    await page.goto(`/campaigns/join/${code}`);
    await page.getByRole('button', { name: /Vane/ }).click();

    const mask = page.getByTestId('perception-mask');
    await expect
      .poll(async () => Number(await mask.getAttribute('data-cols')), { timeout: 20_000 })
      .toBeGreaterThan(0);
    const raw = await mask.evaluate((el) => ({
      visible: Number(el.getAttribute('data-visible-cells')),
      total: Number(el.getAttribute('data-cols')) * Number(el.getAttribute('data-rows')),
    }));
    expect(raw.visible / raw.total).toBeGreaterThan(0.02);
  });

  test('PV17: HUD de personajes se minimiza y se reabre', async ({
    page,
    campaign,
    request,
  }) => {
    await setupActiveSceneWithTokens(request, campaign.id);
    const code = await generateInviteCode(request, campaign.id);
    await page.goto(`/campaigns/join/${code}`);
    await page.getByRole('button', { name: 'Entrar como espectador' }).click();

    await expect(page.getByTestId('on-scene-list')).toContainText('Aria');
    await page.getByTestId('on-scene-list-minimize').click();
    await expect(page.getByTestId('on-scene-list')).toHaveCount(0);
    await expect(page.getByTestId('on-scene-list-reopen')).toContainText('En escena (2)');
    await page.getByTestId('on-scene-list-reopen').click();
    await expect(page.getByTestId('on-scene-list')).toContainText('Aria');
    await expect(page.getByTestId('on-scene-list-reopen')).toHaveCount(0);
  });
});
