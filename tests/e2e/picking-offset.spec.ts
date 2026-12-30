import { BACKEND_URL } from '../config';
import { expect, test } from '../fixtures/campaign-fixture';
import {
  createCharacter,
  createScene,
  getSceneItems,
  PNG_1PX,
  putSceneItems,
  seedTokens,
  uploadBackground,
} from '../helpers/api-helpers';

const OFFSET_Y = -17;

async function worldToScreen(
  page: import('@playwright/test').Page,
  point: { x: number; y: number; z: number },
) {
  const canvas = page.locator('canvas').first();
  await expect(canvas).toBeVisible({ timeout: 15_000 });
  await expect
    .poll(async () => canvas.evaluate((cv, pt) => {
      const c = cv as HTMLCanvasElement & {
        __worldToScreen?: (x: number, y: number, z: number) => { x: number; y: number };
      };
      return !!c.__worldToScreen?.(pt.x, pt.y, pt.z);
    }, point), { timeout: 15_000 })
    .toBe(true);
  const screen = await canvas.evaluate((cv, pt) => {
    const c = cv as HTMLCanvasElement & {
      __worldToScreen: (x: number, y: number, z: number) => { x: number; y: number };
    };
    return c.__worldToScreen(pt.x, pt.y, pt.z);
  }, point);
  const box = await canvas.boundingBox();
  if (!box) throw new Error('canvas sin boundingBox');
  return { x: box.x + screen.x, y: box.y + screen.y };
}

async function setupOffsetScene(
  page: import('@playwright/test').Page,
  request: import('@playwright/test').APIRequestContext,
  campaignId: string,
) {
  const scene = await createScene(request, campaignId, 'Escena offset');
  await uploadBackground(request, campaignId, scene.id, {
    name: 'bg.png',
    mimeType: 'image/png',
    buffer: PNG_1PX,
  });
  const res = await request.put(
    `${BACKEND_URL}/api/campaigns/${campaignId}/scenes/${scene.id}`,
    { data: { model_y_offset: OFFSET_Y, map_scale: 100 } },
  );
  expect(res.status()).toBe(200);
  await page.goto(`/campaigns/${campaignId}`);
  await page.getByLabel('Escena activa').selectOption(scene.id);
  await page.waitForTimeout(900);
  return scene;
}

test.describe('Picking alineado al plano del mapa', () => {
  test('P1: clic derecho marca el punto del mapa que se ve (model_y_offset)', async ({
    page,
    campaign,
    request,
  }) => {
    test.setTimeout(60_000);
    const scene = await setupOffsetScene(page, request, campaign.id);
    const target = { x: 12, y: OFFSET_Y, z: -8 };
    const screen = await worldToScreen(page, target);

    const markerReqPromise = page.waitForRequest(
      (r) => r.method() === 'POST' && r.url().endsWith(`/api/campaigns/${campaign.id}/marker`),
      { timeout: 10_000 },
    );
    await page.mouse.click(screen.x, screen.y, { button: 'right' });
    const markerReq = await markerReqPromise;
    const body = markerReq.postDataJSON() as { x: number; z: number };
    expect(Math.abs(body.x - target.x)).toBeLessThan(1);
    expect(Math.abs(body.z - target.z)).toBeLessThan(1);
    expect(scene.id).toBeTruthy();
  });

  test('P2: clic derecho sobre token abre su menú (mapa con model_y_offset)', async ({
    page,
    campaign,
    request,
  }) => {
    test.setTimeout(60_000);
    const scene = await setupOffsetScene(page, request, campaign.id);
    const aria = await createCharacter(request, campaign.id, { name: 'Aria Offset' });
    await seedTokens(request, campaign.id, scene.id, [
      { entityType: 'character', entityId: aria.id, x: 0, z: 0 },
    ]);
    // Recargar para que el token llegue por WS al canvas
    await page.reload();
    await page.getByTestId('fichas-toggle').click();
    await expect(page.getByText('En escena (1)')).toBeVisible({ timeout: 10_000 });
    // Esperar a que el token monte su useFrame (posicion del Billboard) antes de clickear.
    await page.waitForTimeout(700);

    // TokenSprite duplica el offset: el grupo sube TOKEN_SPRITE_CENTER_Y
    // (0.5) * tokenScale y la mallaOther otra 0.5 * tokenScale adentro ->
    // centro a 1.0 * tokenScale sobre la entidad. Con TOKEN_SCALE_BASE (x10)
    // y token_scale=1 el centro queda a OFFSET_Y + 10 (mas el bob de ~0.4).
    const screen = await worldToScreen(page, { x: 0, y: OFFSET_Y + 10, z: 0 });
    await page.mouse.click(screen.x, screen.y, { button: 'right' });
    await expect(page.getByTestId('context-menu').first()).toBeVisible({ timeout: 5000 });
    await expect(page.getByRole('button', { name: /Seleccionar Aria Offset/ })).toBeVisible();
  });

  test('P3: un asset en modo mapa no se arrastra y conserva edición de escala/rotación', async ({
    page,
    campaign,
    request,
  }) => {
    test.setTimeout(60_000);
    const scene = await createScene(request, campaign.id, 'Mapa fijo');
    await uploadBackground(request, campaign.id, scene.id, {
      name: 'bg.png',
      mimeType: 'image/png',
      buffer: PNG_1PX,
    });
    const mapImage = `data:image/png;base64,${PNG_1PX.toString('base64')}`;
    await putSceneItems(request, campaign.id, scene.id, [{
      id: 'fixed-submap',
      name: 'Submapa fijo',
      x: 0,
      y: 0,
      rotation: 0,
      scale: 4,
      width: 1,
      height: 1,
      layer: 1,
      zIndex: 0,
      visible: true,
      locked: false,
      disableHit: false,
      disableAutoZIndex: false,
      attachmentIds: [],
      disableAttachmentBehavior: [],
      image: mapImage,
      metadata: {
        type: 'image',
        mode: 'map',
        orientation: 'horizontal',
        aspect: 1,
        scaleX: 1,
        scaleY: 1,
        surfaceHeight: 0,
      },
    }]);

    await page.goto(`/campaigns/${campaign.id}`);
    await page.getByLabel('Escena activa').selectOption(scene.id);
    const screen = await worldToScreen(page, { x: 0, y: 0.02, z: 0 });
    await page.mouse.move(screen.x - 35, screen.y);
    await page.mouse.down();
    await page.mouse.move(screen.x + 35, screen.y + 20, { steps: 5 });
    await page.mouse.up();

    const mapScreen = await worldToScreen(page, { x: 0, y: 0.02, z: 0 });
    await page.mouse.click(mapScreen.x, mapScreen.y, { clickCount: 2, delay: 60 });
    const size = page.getByRole('slider', { name: 'Tamaño del recurso' });
    const rotation = page.getByRole('slider', { name: 'Rotación' });
    await expect(size).toBeVisible();
    await expect(rotation).toBeVisible();

    const savePromise = page.waitForResponse(
      (response) => response.request().method() === 'PUT'
        && response.url().endsWith(`/scenes/${scene.id}/items`),
    );
    await size.press('ArrowRight');
    await rotation.press('ArrowRight');
    const save = await savePromise;
    expect(save.ok()).toBeTruthy();

    const savedItem = (await getSceneItems(request, campaign.id, scene.id)).items[0];
    expect(savedItem).toMatchObject({ x: 0, y: 0, rotation: 1, scale: 4.1 });
  });
});
