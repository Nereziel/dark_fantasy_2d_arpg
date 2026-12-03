// MIT — #208 WG2c3n: actual development page, worker and canvas smoke.
import { test, expect, type Page } from '@playwright/test';

const acceptedSeed=198677718;
const preview='region-preview.html';
const waitAccepted=async(page:Page)=>{
  await expect(page.locator('#status')).toHaveAttribute('data-state','accepted');
  await expect(page.locator('#map')).toHaveAttribute('data-layer',/^(terrain|water|crossings|collision|biomes|biome-blend|corruption)$/);
};
const generation=async(page:Page)=>page.locator('#map').getAttribute('data-generation');
const canvasStats=async(page:Page)=>page.locator('#map').evaluate((node:HTMLCanvasElement)=>{
  const data=node.getContext('2d')!.getImageData(0,0,node.width,node.height).data;
  const colors=new Set<string>();let opaque=0;
  for(let i=0;i<data.length;i+=4){
    if(data[i+3]===255)opaque++;
    if(colors.size<64)colors.add(data[i]+'/'+data[i+1]+'/'+data[i+2]+'/'+data[i+3]);
  }
  return {width:node.width,height:node.height,opaque,colors:[...colors].sort()};
});
const selectLayer=async(page:Page,layer:string)=>{
  await page.locator('#layer').selectOption(layer);
  await expect(page.locator('#map')).toHaveAttribute('data-layer',layer);
};
const submit=async(page:Page,seed:number,tolerance:number,resolution:string)=>{
  await page.locator('#seed').fill(String(seed));
  await page.locator('#tolerance').fill(String(tolerance));
  await page.locator('#resolution').selectOption(resolution);
  await page.getByRole('button',{name:'Generate / restart'}).click();
};

test('renders the accepted real worker result, switches layers without a retry and inspects a cell',async({page},info)=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  let workers=0;page.on('worker',()=>workers++);
  await page.goto(preview);
  await waitAccepted(page);
  await expect(page.locator('#details')).toContainText('World seed: '+acceptedSeed);
  await expect(page.locator('#details')).toContainText('Crypt fixture: 4300, 3380 (shift 20.0)');
  const firstGeneration=await generation(page);
  await expect(page.locator('#metrics')).toContainText('Height vertices: 278281');
  await expect(page.locator('#metrics')).toContainText('Surface cells: 277200');
  await expect(page.locator('#metrics')).toContainText('Raster bytes: 1108800');
  await expect(page.locator('#metrics')).toContainText(/Worker generation: \d+\.\d ms/);
  const first=await canvasStats(page);
  expect(first.width).toBe(1320);expect(first.height).toBe(840);
  expect(first.opaque).toBe(first.width*first.height);
  expect(first.colors.length).toBeGreaterThan(8);
  await page.locator('#anchors').uncheck();
  await selectLayer(page,'collision');
  const collision=await canvasStats(page);
  expect(collision.colors).toEqual(['178/76/71/255','55/79/67/255']);
  await expect(page.locator('#legend')).toContainText('Blocked cell');
  await page.locator('#map').click({position:{x:120,y:100}});
  await expect(page.locator('#point')).toContainText('groundElevation:');
  await expect(page.locator('#point')).toContainText('walkingElevation:');
  await expect(page.locator('#point')).toContainText('blocked:');
  for(const layer of ['terrain','water','crossings'])await selectLayer(page,layer);
  await page.locator('#anchors').check();await page.locator('#rivers').check();await page.locator('#samples').check();
  await expect(page.locator('#map')).toHaveAttribute('data-generation',firstGeneration!);
  expect(workers).toBe(1);expect(errors).toEqual([]);
  await info.attach('desktop-overlay',{body:await page.screenshot({fullPage:true}),contentType:'image/png'});
  await page.locator('#samples').uncheck();
  await info.attach('desktop-terrain',{body:await page.screenshot({fullPage:true}),contentType:'image/png'});
  await info.attach('desktop-metrics',{body:await page.locator('#metrics').innerText(),contentType:'text/plain'});
});

test('switches to the elevated isometric view and inspects the owning surface',async({page})=>{
  await page.goto(preview);
  await waitAccepted(page);
  const firstGeneration=await generation(page);
  await page.getByLabel('Map view').selectOption('isometric',{timeout:3000});
  const map=page.locator('#map');
  await expect(map).toHaveAttribute('data-projection','isometric');
  const stats=await canvasStats(page);
  expect(stats.opaque).toBeGreaterThan(0);
  expect(stats.opaque).toBeLessThan(stats.width*stats.height);
  await selectLayer(page,'collision');
  await expect(map).toHaveAttribute('data-projection','isometric');
  await map.click();
  await expect(page.locator('#point')).toContainText('walkingElevation:');
  await map.click({position:{x:4,y:4}});
  await expect(page.locator('#point')).toHaveText('Outside owning surface.');
  await page.getByLabel('Map view').selectOption('flat');
  await expect(map).toHaveAttribute('data-projection','flat');
  expect(await generation(page)).toBe(firstGeneration);
});

test('rejects exhausted exact anchors, clears the canvas and restarts without stale worker state',async({page},info)=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(preview);await waitAccepted(page);
  const old=await generation(page);
  // Fixed fixture: seed 198677718 fails the exact anchor audit on its first
  // terrain. Find an exhausted seed only from the known previous pilot.
  await submit(page,2246822507,0,'10');
  await expect(page.locator('#status')).toHaveAttribute('data-state','rejected');
  await expect(page.locator('#details')).toContainText('Attempt 3:');
  await expect(page.locator('#layer')).toBeDisabled();
  await expect(page.locator('#sites')).toBeDisabled();
  await expect(page.locator('#map')).not.toHaveAttribute('data-sites',/./);
  await expect(page.locator('#map')).not.toHaveAttribute('data-layer',/./);
  expect((await canvasStats(page)).opaque).toBe(0);
  await expect(page.locator('#point')).toHaveText('Select a point on the map.');
  await info.attach('rejected',{body:await page.screenshot({fullPage:true}),contentType:'image/png'});
  // Submit twice without waiting for the first new generation. Only the
  // latest worker can install its result, and controls remain responsive.
  await submit(page,2246822507,160,'40');
  await submit(page,acceptedSeed,160,'10');
  await waitAccepted(page);
  expect(await generation(page)).not.toBe(old);
  await expect(page.locator('#details')).toContainText('World seed: '+acceptedSeed);
  await expect(page.locator('#metrics')).toContainText('Raster bytes: 1108800');
  expect(errors).toEqual([]);
});

test('renders on a narrow touch-size viewport without horizontal overflow',async({page},info)=>{
  await page.setViewportSize({width:390,height:844});
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(preview);await waitAccepted(page);
  const extent=await page.evaluate(()=>({viewport:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));
  expect(extent.scroll).toBeLessThanOrEqual(extent.viewport+1);
  await expect(page.locator('#map')).toBeVisible();
  await selectLayer(page,'terrain');
  await page.locator('#map').click({position:{x:100,y:80}});
  await expect(page.locator('#point')).toContainText('groundElevation:');
  const beforeResize=await generation(page);
  await page.setViewportSize({width:700,height:900});
  await page.setViewportSize({width:390,height:844});
  await expect(page.locator('#map')).toHaveAttribute('data-generation',beforeResize!);
  await info.attach('narrow-viewport',{body:await page.screenshot({fullPage:true}),contentType:'image/png'});
  await info.attach('narrow-metrics',{body:await page.locator('#metrics').innerText(),contentType:'text/plain'});
  await page.getByLabel('Map view').selectOption('isometric');
  await expect(page.locator('#map')).toHaveAttribute('data-projection','isometric');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(extent.viewport+1);
  await page.locator('#map').click();
  await expect(page.locator('#point')).toContainText('walkingElevation:');
  expect(errors).toEqual([]);
});

test('measures all three height lattices for the same accepted world seed',async({page},info)=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(preview);await waitAccepted(page);
  for(const [resolution,vertices,cells,bytes] of [
    ['10',278281,277200,1108800],['20',69841,69300,277200],['40',17596,17325,69300]
  ] as const){
    if(resolution!=='10'){
      const previous=await generation(page);
      await submit(page,acceptedSeed,160,resolution);await waitAccepted(page);
      expect(await generation(page)).not.toBe(previous);
    }
    await expect(page.locator('#details')).toContainText('Terrain seed: '+acceptedSeed);
    await expect(page.locator('#metrics')).toContainText('Height vertices: '+vertices);
    await expect(page.locator('#metrics')).toContainText('Surface cells: '+cells);
    await expect(page.locator('#metrics')).toContainText('Raster bytes: '+bytes);
    await info.attach('lattice-'+resolution+'-metrics',{body:await page.locator('#metrics').innerText(),contentType:'text/plain'});
    await info.attach('lattice-'+resolution+'-map',{body:await page.screenshot({fullPage:true}),contentType:'image/png'});
  }
  expect(errors).toEqual([]);
});

test('shows ecological labels, blended colors and footprint sample candidates without regenerating',async({page},info)=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  let workers=0;page.on('worker',()=>workers++);
  await page.goto(preview);await waitAccepted(page);
  const first=await generation(page);
  await page.locator('#anchors').uncheck();
  await expect(page.locator('#details')).toContainText('Biome coverage:');
  await expect(page.locator('#details')).toContainText('Site sample counts (largest navigation component / all):');
  await expect(page.locator('#metrics')).toContainText(/Biome derivation: \d+\.\d ms/);
  await expect(page.locator('#metrics')).toContainText(/Site suitability: \d+\.\d ms/);
  await selectLayer(page,'biomes');
  await expect(page.locator('#legend')).toContainText('deep-forest');
  await expect(page.locator('#legend')).toContainText('water-reservation');
  const categorical=await canvasStats(page);
  expect(categorical.opaque).toBe(categorical.width*categorical.height);
  expect(categorical.colors.length).toBeGreaterThanOrEqual(7);
  await info.attach('biome-categorical',{body:await page.screenshot({fullPage:true}),contentType:'image/png'});
  await selectLayer(page,'biome-blend');
  await expect(page.locator('#legend')).toContainText('Weighted land colors');
  const mixed=await canvasStats(page);
  expect(mixed.opaque).toBe(mixed.width*mixed.height);
  expect(mixed.colors.length).toBeGreaterThan(categorical.colors.length);
  await info.attach('biome-blend',{body:await page.screenshot({fullPage:true}),contentType:'image/png'});
  for(const kind of ['settlement','camp','exploration','road']){
    await page.locator('#sites').selectOption(kind);
    await expect(page.locator('#map')).toHaveAttribute('data-sites',kind);
    await expect(page.locator('#legend')).toContainText(kind+' sample centers');
  }
  await page.locator('#sites').selectOption('settlement');
  await page.locator('#map').click({position:{x:120,y:100}});
  await expect(page.locator('#point')).toContainText('biome:');
  await expect(page.locator('#point')).toContainText('biomeWeights:');
  await expect(page.locator('#point')).toContainText('siteSample:');
  await info.attach('settlement-samples',{body:await page.screenshot({fullPage:true}),contentType:'image/png'});
  await page.setViewportSize({width:390,height:844});
  const extent=await page.evaluate(()=>({viewport:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));
  expect(extent.scroll).toBeLessThanOrEqual(extent.viewport+1);
  await info.attach('biome-narrow',{body:await page.screenshot({fullPage:true}),contentType:'image/png'});
  await expect(page.locator('#map')).toHaveAttribute('data-generation',first!);
  expect(workers).toBe(1);expect(errors).toEqual([]);
  await info.attach('biome-metrics',{body:await page.locator('#metrics').innerText(),contentType:'text/plain'});
});

test('shows source-driven corruption, provenance and unchanged terrain generation',async({page},info)=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  let workers=0;page.on('worker',()=>workers++);
  await page.goto(preview);await waitAccepted(page);
  const first=await generation(page);
  await expect(page.locator('#details')).toContainText('Corruption (synthetic sources):');
  await expect(page.locator('#details')).toContainText('crypt-fixture / crypt @ 4300, 3380');
  await expect(page.locator('#metrics')).toContainText(/Corruption derivation: \d+\.\d ms/);
  await page.locator('#anchors').uncheck();
  await selectLayer(page,'biome-blend');
  const clean=await page.locator('#map').evaluate((node:HTMLCanvasElement)=>node.toDataURL());
  await selectLayer(page,'corruption');
  await expect(page.locator('#legend')).toContainText('strongest local source');
  expect(await page.locator('#map').evaluate((node:HTMLCanvasElement)=>node.toDataURL())).not.toBe(clean);
  const map=page.locator('#map'),box=(await map.boundingBox())!;
  await map.click({position:{x:1+(box.width-2)*4300/6600,y:1+(box.height-2)*3380/4200}});
  await expect(page.locator('#point')).toContainText('corruption:');
  await expect(page.locator('#point')).toContainText('"sourceId":"crypt-fixture"');
  await info.attach('corruption-map',{body:await page.screenshot({fullPage:true}),contentType:'image/png'});
  await info.attach('corruption-metrics',{body:await page.locator('#metrics').innerText(),contentType:'text/plain'});
  await selectLayer(page,'collision');await selectLayer(page,'corruption');
  await expect(map).toHaveAttribute('data-generation',first!);
  expect(workers).toBe(1);expect(errors).toEqual([]);
});

test('shows actual Act I site reservations, building pads and selected roads on the owning terrain',async({page},info)=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  let workers=0;page.on('worker',()=>workers++);
  await page.goto(preview);await waitAccepted(page);
  await page.locator('#preview-mode').selectOption('act-i');
  await expect(page.locator('#tolerance')).toBeDisabled();
  await page.locator('#seed').fill('2246822507');
  await page.locator('#resolution').selectOption('20');
  await page.getByRole('button',{name:'Generate / restart'}).click();
  await waitAccepted(page);
  const map=page.locator('#map'),gen=await generation(page);
  await expect(map).toHaveAttribute('data-preview-mode','act-i');
  await expect(page.locator('#details')).toContainText('Act I site reservations: 12');
  await expect(page.locator('#details')).toContainText('Proposed buildings: 7');
  await expect(page.locator('#details')).toContainText('Main and loop road length: 14280');
  await expect(page.locator('#details')).toContainText('Secondary trail length: 840');
  await expect(page.locator('#details')).toContainText('Connected trail targets: 3 / 3');
  await expect(page.locator('#details')).not.toContainText('Town fixture');
  await expect(page.locator('#details')).toContainText('Corruption: no sources in Act I diagnostic');
  await page.locator('#anchors').uncheck();
  await selectLayer(page,'biome-blend');
  const clean=await map.evaluate((node:HTMLCanvasElement)=>node.toDataURL());
  await page.locator('#layout-overlay').check();
  await expect(map).toHaveAttribute('data-layout-overlay','true');
  await expect(page.locator('#legend')).toContainText('Proposed buildings');
  const sites=await map.evaluate((node:HTMLCanvasElement)=>node.toDataURL());
  expect(sites).not.toBe(clean);
  await page.locator('#road-overlay').check();
  await expect(map).toHaveAttribute('data-road-overlay','true');
  await expect(page.locator('#legend')).toContainText('Secondary trail');
  expect(await map.evaluate((node:HTMLCanvasElement)=>node.toDataURL())).not.toBe(sites);
  await info.attach('act-i-site-and-road-preview',{body:await page.screenshot({fullPage:true}),contentType:'image/png'});
  await page.locator('#road-overlay').uncheck();
  await page.locator('#layout-overlay').uncheck();
  expect(await map.evaluate((node:HTMLCanvasElement)=>node.toDataURL())).toBe(clean);
  await page.locator('#layout-overlay').check();
  await page.locator('#road-overlay').check();
  await selectLayer(page,'collision');await selectLayer(page,'biome-blend');
  await expect(map).toHaveAttribute('data-generation',gen!);
  await page.setViewportSize({width:390,height:844});
  const extent=await page.evaluate(()=>({viewport:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));
  expect(extent.scroll).toBeLessThanOrEqual(extent.viewport+1);
  await info.attach('act-i-narrow-preview',{body:await page.screenshot({fullPage:true}),contentType:'image/png'});
  expect(workers).toBe(2);expect(errors).toEqual([]);
  await page.locator('#seed').fill('397355436');
  await page.getByRole('button',{name:'Generate / restart'}).click();
  await expect(page.locator('#status')).toHaveAttribute('data-state','rejected');
  await expect(page.locator('#layout-overlay')).toBeDisabled();
  await expect(page.locator('#road-overlay')).toBeDisabled();
  await expect(map).not.toHaveAttribute('data-preview-mode',/./);
  expect((await canvasStats(page)).opaque).toBe(0);
  await expect(page.locator('#details')).toContainText('Missing sites:');
  expect(errors).toEqual([]);
});
