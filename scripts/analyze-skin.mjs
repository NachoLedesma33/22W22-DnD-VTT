// Análisis de room skins: raycast vertical para hallar altura del piso
// en el punto del mapa de juego, y cobertura del ambiente.
// Uso: node scripts/analyze-skin.mjs <skinDir> <scale> <offsetX> <offsetZ> <mapAnchorY>
import draco3d from 'draco3dgltf';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../apps/dm/public/room');

const [,, dir, scaleStr, oxStr, ozStr, mapYStr, floorStr, rawStr] = process.argv;
const RAW = rawStr === '1'; // modo real: world = floorOffset + scale*local (sin centrado)
const scale = parseFloat(scaleStr || '1');
const offsetX = parseFloat(oxStr || '0');
const offsetZ = parseFloat(ozStr || '0');
const mapY = parseFloat(mapYStr || '0');
const floorOffset = parseFloat(floorStr || '0');

const decoder = await draco3d.createDecoderModule();
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'draco3d.decoder': decoder });
const dirPath = path.join(ROOT, dir);
const file = ['scene.glb', 'scene.gltf'].map(f => path.join(dirPath, f)).find(f => fs.existsSync(f));
const doc = await io.read(file);
const root = doc.getRoot();

// world matrix por nodo (TRS)
function trs(n) {
  if (n.getMatrix) { const m = n.getMatrix(); return m; }
  const t = n.getTranslation(); const q = n.getRotation(); const s = n.getScale();
  const [x, y, z, w] = q; const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
  const [sx, sy, sz] = s;
  // column-major como three
  return [
    (1 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0,
    (xy - wz) * sy, (1 - (xx + zz)) * sy, (yz + wx) * sy, 0,
    (xz + wy) * sz, (yz - wx) * sz, (1 - (xx + yy)) * sz, 0,
    t[0], t[1], t[2], 1,
  ];
}
function mul(a, b) {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; }
  return o;
}
function xform(m, x, y, z) {
  return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
}

// triángulos en espacio mundo del MODELO (sin scale del skin)
const tris = [];
const scene = root.listScenes()[0];
const I = [1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
function visit(node, parentM) {
  const m = mul(parentM, trs(node));
  const mesh = node.getMesh();
  if (mesh) {
    for (const prim of mesh.listPrimitives()) {
      const pos = prim.getAttribute('POSITION');
      if (!pos) continue;
      const idx = prim.getIndices();
      const arr = pos.getArray();
      const n = pos.getCount();
      const verts = new Float64Array(n * 3);
      for (let i = 0; i < n; i++) {
        const [wx, wy, wz] = xform(m, arr[i*3], arr[i*3+1], arr[i*3+2]);
        verts[i*3] = wx; verts[i*3+1] = wy; verts[i*3+2] = wz;
      }
      const triCount = idx ? idx.getCount() / 3 : n / 3;
      for (let t = 0; t < triCount; t++) {
        const a = idx ? idx.getScalar(t*3) : t*3;
        const b = idx ? idx.getScalar(t*3+1) : t*3+1;
        const c = idx ? idx.getScalar(t*3+2) : t*3+2;
        tris.push([verts[a*3],verts[a*3+1],verts[a*3+2], verts[b*3],verts[b*3+1],verts[b*3+2], verts[c*3],verts[c*3+1],verts[c*3+2]]);
      }
    }
  }
  for (const child of node.listChildren()) visit(child, m);
}
for (const n of scene.listChildren()) visit(n, I);
console.log('tris:', tris.length);

// centro del bbox (prepareRoomBackground lo resta, en los 3 ejes)
let mnY = 1e9, mxY = -1e9, mnX = 1e9, mxX = -1e9, mnZ = 1e9, mxZ = -1e9;
for (const t of tris) {
  for (let i = 0; i < 9; i += 3) {
    if (t[i] < mnX) mnX = t[i]; if (t[i] > mxX) mxX = t[i];
    if (t[i+1] < mnY) mnY = t[i+1]; if (t[i+1] > mxY) mxY = t[i+1];
    if (t[i+2] < mnZ) mnZ = t[i+2]; if (t[i+2] > mxZ) mxZ = t[i+2];
  }
}
const centerY = (mnY + mxY) / 2;
const centerX = (mnX + mxX) / 2;
const centerZ = (mnZ + mxZ) / 2;
console.log('bbox local min:', mnX.toFixed(3), mnY.toFixed(3), mnZ.toFixed(3));
console.log('bbox local max:', mxX.toFixed(3), mxY.toFixed(3), mxZ.toFixed(3));
console.log('bbox center local:', centerX.toFixed(2), centerY.toFixed(2), centerZ.toFixed(2));

// raycast vertical (Möller–Trumbore), rayo de arriba hacia abajo
function rayDown(ox, oy, oz) {
  const hits = [];
  const dx=0, dy=-1, dz=0;
  for (const t of tris) {
    const [ax,ay,az,bx,by,bz,cx,cy,cz]=t;
    const e1x=bx-ax,e1y=by-ay,e1z=bz-az, e2x=cx-ax,e2y=cy-ay,e2z=cz-az;
    const px=dy*e2z-dz*e2y, py=dz*e2x-dx*e2z, pz=dx*e2y-dy*e2x;
    const det=e1x*px+e1y*py+e1z*pz;
    if (Math.abs(det)<1e-12) continue;
    const inv=1/det;
    const tx=ox-ax,ty=oy-ay,tz=oz-az;
    const u=(tx*px+ty*py+tz*pz)*inv; if(u<0||u>1)continue;
    const qx=ty*e1z-tz*e1y, qy=tz*e1x-tx*e1z, qz=tx*e1y-ty*e1x;
    const v=(dx*qx+dy*qy+dz*qz)*inv; if(v<0||u+v>1)continue;
    const tt=(e2x*qx+e2y*qy+e2z*qz)*inv;
    if(tt>0) hits.push(oy-tt);
  }
  hits.sort((a,b)=>b-a); // de arriba hacia abajo: mayor y primero
  return hits;
}

// mundo = local' * scale + offset ; local' = local - center
// => local = (mundo - offset)/scale + center
const probePoints = [];
for (let wx = -6000; wx <= 6000; wx += 2000) for (let wz = -6000; wz <= 6000; wz += 2000) probePoints.push([wx, wz]);
for (const [wx, wz] of probePoints) {
  const lx = RAW ? (wx - offsetX) / scale : (wx - offsetX) / scale + centerX;
  const lz = RAW ? (wz - offsetZ) / scale : (wz - offsetZ) / scale + centerZ;
  const hits = rayDown(lx, 1e6, lz);
  const world = RAW ? hits.map(h => h * scale + floorOffset) : hits.map(h => (h - centerY) * scale + floorOffset);
  world.sort((a, b) => b - a);
  // piso = superficie mas alta por debajo de mapY+200 (lo que se pisa)
  const floor = world.filter(h => h < mapY + 200).pop();
  const ceil = world[0];
  console.log(`(${wx},${wz}) piso:${floor === undefined ? '-' : floor.toFixed(0)} techo:${ceil === undefined ? '-' : ceil.toFixed(0)} nhits:${world.length}`);
}
