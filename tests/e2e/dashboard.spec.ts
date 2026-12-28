import { BACKEND_URL } from '../config';
import { expect, test } from '../fixtures/campaign-fixture';
import {
  assetExists,
  createCharacter,
  createNpc,
  createScene,
  getSceneCharacters,
  listScenes,
  loadAsset,
  PNG_1PX,
  seedToken,
  uploadBackground,
  uploadPortrait,
} from '../helpers/api-helpers';

const TAVERN_MAP = 'maps/tavern-1536.jpg';

async function openSceneWithBackground(
  page: import('@playwright/test').Page,
  campaignId: string,
  sceneId: string,
) {
  await page.goto(`/campaigns/${campaignId}`);
  await page.getByLabel('Escena activa').selectOption(sceneId);
  const bg = assetExists(TAVERN_MAP) ? loadAsset(TAVERN_MAP) : null;
  await page.setInputFiles(
    '[data-testid="bg-upload-input"]',
    bg
      ? { name: bg.name, mimeType: bg.mimeType, buffer: bg.buffer }
      : { name: 'bg.png', mimeType: 'image/png', buffer: PNG_1PX },
  );

  const canvas = page.locator('canvas').first();
  await expect(canvas).toBeVisible({ timeout: 15_000 });
  await page.waitForFunction(
    () =>
      !Array.from(document.querySelectorAll('div')).some(
        (d) => d.textContent === 'Loading 3D scene...' && d.className.includes('w-full'),
      ) && !!document.querySelector('canvas'),
    undefined,
    { timeout: 15_000 },
  );
  await page.waitForTimeout(700);
  await expect(canvas).toBeVisible();
  return canvas;
}

test.describe('Dashboard VTT Core', () => {
  test('D0b: el DM ve si la conexion con los jugadores esta viva', async ({
    page,
    campaign,
  }) => {
    await page.goto(`/campaigns/${campaign.id}`);

    // El WS del DM esta abierto (el backend local responde): el aviso dice
    // "Conectado" y no "Reconectando".
    const estado = page.getByTestId('ws-status');
    await expect(estado).toBeVisible({ timeout: 15_000 });
    await expect(estado).toContainText('Conectado', { timeout: 15_000 });
  });

  test('D0: el menú Construir cierra con click afuera y con Escape', async ({
    page,
    campaign,
    request,
  }) => {
    await createScene(request, campaign.id, 'Escena Menús');

    await page.goto(`/campaigns/${campaign.id}`);
    const buildMenu = page.getByTestId('build-menu');
    const trigger = page.getByRole('button', { name: /Construir/i });

    await trigger.dispatchEvent('click');
    await expect(buildMenu).toBeVisible();

    // Click en un lugar neutral: el menú tiene que irse. Este caso no existía y
    // por eso un selector inválido en useAnchoredMenu pasó desapercibido: el
    // hook lanzaba SyntaxError, onClose nunca corría y el menú quedaba abierto.
    // Click por coordenada (margen izquierdo) y no por locator: el heading del
    // tablero es sr-only y el canvas dispara la selección de tokens.
    await page.mouse.click(20, 320);
    await expect(buildMenu).toBeHidden();

    await trigger.dispatchEvent('click');
    await expect(buildMenu).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(buildMenu).toBeHidden();
  });

  test('D1: carga campaña con escenas listadas', async ({ page, campaign, request }) => {
    await createScene(request, campaign.id, 'Escena Uno');

    await page.goto(`/campaigns/${campaign.id}`);

    await expect(page.getByRole('link', { name: campaign.name })).toBeVisible();
    await expect(page.getByLabel('Escena activa')).toContainText('Escena Uno');
    await expect(page.getByText('1/1')).toBeVisible();
  });

  test('D2: selecciona escena y renderiza canvas con background', async ({ page, campaign, request }) => {
    const scene = await createScene(request, campaign.id, 'Escena Dos');

    await page.goto(`/campaigns/${campaign.id}`);
    await page.getByLabel('Escena activa').selectOption(scene.id);

    await expect(page.getByText('Sin escena seleccionada')).toBeVisible();

    const bg = assetExists(TAVERN_MAP) ? loadAsset(TAVERN_MAP) : null;
    await page.setInputFiles(
      '[data-testid="bg-upload-input"]',
      bg
        ? { name: bg.name, mimeType: bg.mimeType, buffer: bg.buffer }
        : { name: 'bg.png', mimeType: 'image/png', buffer: PNG_1PX },
    );

    await expect(page.locator('canvas').first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Sin escena seleccionada')).toHaveCount(0);
  });

  test('D3: coloca token en escena desde el tray', async ({ page, campaign, request }) => {
    const scene = await createScene(request, campaign.id, 'Escena Tres');
    await createCharacter(request, campaign.id, { name: 'Aria' });

    await openSceneWithBackground(page, campaign.id, scene.id);

    await page.getByTestId('fichas-toggle').click();
    await expect(page.getByText('En escena (0)')).toBeVisible();
    await expect(page.getByText('Sin tokens colocados')).toBeVisible();

    await page.getByRole('button', { name: 'Aria' }).click();
    await expect(page.getByText('Hacé clic en el mapa para colocar (Esc cancela)')).toBeVisible();

    const canvas = page.locator('canvas').first();
    const box = await canvas.boundingBox();
    if (!box) throw new Error('canvas sin boundingBox');
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);

    await expect(page.getByText('En escena (1)')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText('Sin tokens colocados')).toHaveCount(0);

    const sceneChars = await getSceneCharacters(request, campaign.id, scene.id);
    expect(sceneChars).toHaveLength(1);
    expect(sceneChars[0].entity_id).toBeTruthy();
  });

  test('D4: arrastra token y persiste nueva posición', async ({ page, campaign, request }) => {
    const scene = await createScene(request, campaign.id, 'Escena Cuatro');
    const char = await createCharacter(request, campaign.id, { name: 'Borin' });
    const seeded = await seedToken(request, campaign.id, scene.id, 'character', char.id, 0, 0);
    const sceneCharId = seeded[0].id;

    await openSceneWithBackground(page, campaign.id, scene.id);
    await page.getByTestId('fichas-toggle').click();
    await expect(page.getByText('En escena (1)')).toBeVisible();

    const canvas = page.locator('canvas').first();
    const box = await canvas.boundingBox();
    if (!box) throw new Error('canvas sin boundingBox');

    await canvas.evaluate(
      (el, id) => {
        const c = el as HTMLCanvasElement & {
          __startDrag?: (sceneCharId: string, clientX?: number, clientY?: number, tokenX?: number, tokenZ?: number) => void;
        };
        if (!c.__startDrag) throw new Error('__startDrag no disponible');
        c.__startDrag(id);
      },
      sceneCharId,
    );

    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 - 60, { steps: 10 });
    await page.mouse.up();

    await expect
      .poll(
        async () => {
          const moved = await getSceneCharacters(request, campaign.id, scene.id);
          return moved[0]?.x !== 0 || moved[0]?.z !== 0;
        },
        { timeout: 15_000 },
      )
      .toBe(true);

    const sceneChars = await getSceneCharacters(request, campaign.id, scene.id);
    expect(sceneChars).toHaveLength(1);
    expect(
      sceneChars[0].x !== 0 || sceneChars[0].z !== 0,
      `token no se movió: x=${sceneChars[0].x}, z=${sceneChars[0].z}`,
    ).toBe(true);
  });

  test('D4b: perder el foco (DevTools) durante un drag no deja la cámara muerta', async ({
    page,
    campaign,
    request,
  }) => {
    const scene = await createScene(request, campaign.id, 'Escena Foco');
    const char = await createCharacter(request, campaign.id, { name: 'Foco' });
    const seeded = await seedToken(request, campaign.id, scene.id, 'character', char.id, 0, 0);
    const sceneCharId = seeded[0].id;

    const canvas = await openSceneWithBackground(page, campaign.id, scene.id);

    const projectOffset = () =>
      canvas.evaluate((el) => {
        const c = el as HTMLCanvasElement & {
          __worldToScreen?: (x: number, y: number, z: number) => { x: number; y: number };
        };
        if (!c.__worldToScreen) throw new Error('__worldToScreen no disponible');
        return c.__worldToScreen(2, 0, 2);
      });

    // Arrancamos un drag (esto apaga los OrbitControls) y simulamos que el foco
    // se va a DevTools: el canvas nunca recibe el pointerup que reactivaba los
    // controles. Regresión: antes, zoom/pan/rotate y el foco de cámara quedaban
    // muertos hasta recargar.
    await canvas.evaluate(
      (el, id) => {
        const c = el as HTMLCanvasElement & { __startDrag?: (id: string) => void };
        if (!c.__startDrag) throw new Error('__startDrag no disponible');
        c.__startDrag(id);
      },
      sceneCharId,
    );
    await expect(canvas).toHaveCSS('cursor', 'grabbing');
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    // El safety net devuelve el control de cámara al perder el foco.
    await expect(canvas).toHaveCSS('cursor', 'auto');

    const box = await canvas.boundingBox();
    if (!box) throw new Error('canvas sin boundingBox');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const before = await projectOffset();
    await page.mouse.wheel(0, -400);
    await expect
      .poll(
        async () => {
          const after = await projectOffset();
          return Math.hypot(after.x - before.x, after.y - before.y);
        },
        { timeout: 5_000 },
      )
      .toBeGreaterThan(2);
  });

  test('D5: click en token abre character sheet con datos', async ({ page, campaign, request }) => {
    const scene = await createScene(request, campaign.id, 'Escena Sheet');
    const char = await createCharacter(request, campaign.id, {
      name: 'Cedric',
      vigor: '+',
      intelligence: '/',
      dexterity: '-',
      cunning: '/',
      max_pv: 13,
      max_pm: 8,
    });
    await seedToken(request, campaign.id, scene.id, 'character', char.id, 0, 0);

    await page.goto(`/campaigns/${campaign.id}`);
    await page.getByTestId('fichas-toggle').click();
    await expect(page.getByText('En escena (1)')).toBeVisible({ timeout: 10_000 });
    await page.getByRole('button', { name: 'Cedric' }).click();

    await expect(page.getByText('PV máx.')).toBeVisible();
    await expect(page.locator('input.text-red-400')).toHaveValue('13');
    await expect(page.locator('input.text-blue-400')).toHaveValue('8');
  });

  test('D6: tecla D abre dice roller y Escape cierra', async ({ page, campaign }) => {
    // La mesa 3D (default) reemplaza al roller numerico; aca probamos este ultimo.
    await page.addInitScript(() => localStorage.setItem('dice3d', '0'));
    await page.goto(`/campaigns/${campaign.id}`);
    await page.getByTitle('Acciones del DM').hover();
    await expect(page.getByTitle('Tirar dados (D)')).toBeVisible();

    await page.keyboard.press('d');
    await expect(page.getByText('Tipo de dado')).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(page.getByText('Tipo de dado')).toHaveCount(0);
  });

  test('D7: tecla N abre notebook y Escape cierra', async ({ page, campaign }) => {
    await page.goto(`/campaigns/${campaign.id}`);
    await page.getByTitle('Acciones del DM').hover();
    await expect(page.getByTitle('Cuaderno del DM (N)')).toBeVisible();

    await page.keyboard.press('n');
    await expect(page.getByRole('button', { name: '+ Nueva nota' })).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: '+ Nueva nota' })).toHaveCount(0);
  });

  test('D8: tecla R abre recap y Escape cierra', async ({ page, campaign }) => {
    await page.goto(`/campaigns/${campaign.id}`);
    await page.getByTitle('Acciones del DM').hover();
    await expect(page.getByTitle('Resumen de sesión (R)')).toBeVisible();

    await page.keyboard.press('r');
    await expect(page.getByRole('button', { name: 'Resumen IA' })).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Resumen IA' })).toHaveCount(0);
  });

  test('D9: background y retratos reales renderizan sin errores de textura @showcase', async ({ page, campaign, request }) => {
    test.skip(!assetExists(TAVERN_MAP), 'assets de demo no descargados (ver tests/assets/README.md)');

    const webglErrors: string[] = [];
    page.on('console', (m) => {
      if (/texSubImage|INVALID_VALUE/i.test(m.text())) webglErrors.push(m.text());
    });
    const staticFailures: string[] = [];
    page.on('requestfailed', (req) => {
      if (req.url().includes('/api/static/')) staticFailures.push(`${req.url()}: ${req.failure()?.errorText}`);
    });

    const scene = await createScene(request, campaign.id, 'Escena Real');
    await uploadBackground(request, campaign.id, scene.id, loadAsset(TAVERN_MAP));

    const aria = await createCharacter(request, campaign.id, { name: 'Aria' });
    await uploadPortrait(
      request,
      campaign.id,
      'character',
      aria.id,
      loadAsset('portraits/velazquez_portraits/female_01.png'),
    );
    const dain = await createNpc(request, campaign.id, {
      name: 'Capitán Dain',
      description: 'Guardia retirado que bebe en la esquina.',
    });
    await uploadPortrait(
      request,
      campaign.id,
      'npc',
      dain.id,
      loadAsset('portraits/velazquez_portraits/male_12.png'),
    );
    await seedToken(request, campaign.id, scene.id, 'character', aria.id, 0, 0);

    const portraitLoaded = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/static/`) &&
        res.url().includes(aria.id) &&
        res.request().resourceType() === 'image' &&
        res.status() === 200,
      { timeout: 15_000 },
    );

    await page.goto(`/campaigns/${campaign.id}`);
    await page.getByLabel('Escena activa').selectOption(scene.id);
    await expect(page.locator('canvas').first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Sin escena seleccionada')).toHaveCount(0);
    await page.waitForTimeout(1500);

    const seeded = (await listScenes(request, campaign.id)).find((s) => s.id === scene.id);
    expect(seeded?.background_path).toBeTruthy();
    const bgUrl = `${BACKEND_URL}/api/static/${seeded!.background_path!
      .replace(/\\/g, '/')
      .split('/assets/')[1]}`;

    const stats = await page.evaluate(async (url) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.src = url;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = 64;
      c.height = 64;
      const ctx = c.getContext('2d');
      if (!ctx) throw new Error('sin contexto 2d');
      ctx.drawImage(img, 0, 0, 64, 64);
      const data = ctx.getImageData(0, 0, 64, 64).data;
      const colors = new Set<string>();
      let black = 0;
      for (let i = 0; i < data.length; i += 4) {
        colors.add(`${data[i] >> 4},${data[i + 1] >> 4},${data[i + 2] >> 4}`);
        if (data[i] + data[i + 1] + data[i + 2] < 15) black++;
      }
      return { w: img.naturalWidth, h: img.naturalHeight, colors: colors.size, black };
    }, bgUrl);

    expect(stats.w, 'imagen decodifica con dimensiones reales').toBeGreaterThan(256);
    expect(stats.colors, 'variedad de colores (no plano negro)').toBeGreaterThan(30);
    expect(stats.black / (64 * 64), 'menos del 50% de pixeles negros').toBeLessThan(0.5);

    const portraitRes = await portraitLoaded;
    expect(portraitRes.status()).toBe(200);

    expect(webglErrors, `errores WebGL: ${webglErrors.join(' | ')}`).toHaveLength(0);
    expect(staticFailures, `requests estáticos fallidos: ${staticFailures.join(' | ')}`).toHaveLength(0);
  });

  test('D20: ajusta el tamaño del marco desde doble clic en token 2D', async ({ page, campaign, request }) => {
    const scene = await createScene(request, campaign.id, 'Escena Marco 2D');
    const created = await request.post(`${BACKEND_URL}/api/campaigns/${campaign.id}/characters`, {
      data: {
        name: 'Marco2D',
        frame: 'gold',
        visual_config_json: { frame: { version: 1, scale: 1, x: 0, y: 0 } },
      },
    });
    expect(created.ok()).toBeTruthy();
    const char = (await created.json()) as { id: string };
    await seedToken(request, campaign.id, scene.id, 'character', char.id, 0, 0);

    await openSceneWithBackground(page, campaign.id, scene.id);
    await page.getByTestId('fichas-toggle').click();
    await expect(page.getByText('En escena (1)')).toBeVisible({ timeout: 10_000 });
    await page.getByTestId('fichas-toggle').click();
    const canvas = page.locator('canvas').first();
    const box = await canvas.boundingBox();
    if (!box) throw new Error('canvas sin boundingBox');
    await canvas.dblclick({ position: { x: box.width / 2, y: box.height / 2 - 45 } });

    const popup = page.getByTestId('token-quick-edit');
    await expect(popup).toBeVisible({ timeout: 10_000 });
    const slider = popup.getByLabel('Tamaño del marco');
    await expect(slider).toBeVisible();

    const putPromise = page.waitForResponse(
      (res) => res.url().includes(`/characters/${char.id}`) && res.request().method() === 'PUT',
      { timeout: 10_000 },
    );
    await slider.evaluate((el) => {
      const input = el as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(input, '1.6');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await putPromise;

    const stored = await request.get(`${BACKEND_URL}/api/campaigns/${campaign.id}/characters/${char.id}`);
    const config = (await stored.json()) as { visual_config_json: { frame: { scale: number } } };
    expect(config.visual_config_json.frame.scale).toBe(1.6);
  });
});
