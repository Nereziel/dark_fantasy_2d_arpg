// MIT — local development-only diagnostic; not imported by the game entry point.
import { REGION_PREVIEW_COLORS, REGION_BIOME_PALETTE, REGION_CORRUPTION_COLOR, isBiomePreviewLayer, type RegionPreviewLayer, type PreviewRaster } from '../game/world/regionPreviewGeometry';
import type { PreviewRequest, PreviewResponse, PreviewMetadata, PreviewRasterMetrics } from './regionPreview.worker';
import { REGION_BIOMES } from '../game/world/regionBiomes';
import { REGION_SITE_FLAGS, type RegionSiteKind } from '../game/world/regionSuitability';
import type { Point } from '../game/core/types';

if(!import.meta.env.DEV)throw Error('Region preview is development-only');
const get=<T extends HTMLElement>(id: string): T=>{
  const e=document.getElementById(id);
  if(!e)throw Error('Missing preview element '+id);
  return e as T;
};
const form=get<HTMLFormElement>('generate'),seed=get<HTMLInputElement>('seed'),
  tolerance=get<HTMLInputElement>('tolerance'),resolution=get<HTMLSelectElement>('resolution'),
  layer=get<HTMLSelectElement>('layer'),anchors=get<HTMLInputElement>('anchors'),
  rivers=get<HTMLInputElement>('rivers'),samples=get<HTMLInputElement>('samples'),sites=get<HTMLSelectElement>('sites');
const status=get<HTMLElement>('status'),details=get<HTMLElement>('details'),metrics=get<HTMLElement>('metrics'),
  point=get<HTMLElement>('point'),legend=get<HTMLElement>('legend'),map=get<HTMLCanvasElement>('map');
const ctx=map.getContext('2d')!,buffer=document.createElement('canvas'),pixels=buffer.getContext('2d')!;
let worker: Worker|undefined,metadata: PreviewMetadata|undefined,raster: PreviewRaster|undefined;
let inspection=0,selectedPoint: Point|undefined,installedLayer: RegionPreviewLayer='crossings';
let generation=0,generationStarted=0,firstPaintMs:number|undefined;
let lastDisplayWidth=0,lastDisplayHeight=0;
const layerValue=()=>layer.value as RegionPreviewLayer;
const send=(request: PreviewRequest)=>worker?.postMessage(request);
function clearMap(): void {
  metadata=undefined;raster=undefined;selectedPoint=undefined;inspection++;
  layer.disabled=true;sites.disabled=true;map.removeAttribute('data-sites');map.removeAttribute('data-layer');map.removeAttribute('data-generation');
  ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,map.width,map.height);
  metrics.textContent='No accepted candidate.';
  legend.replaceChildren();point.textContent='Select a point on the map.';
}
function drawLegend(): void {
  const colors=REGION_PREVIEW_COLORS,l=installedLayer;
  const entries: [string,readonly number[]][]=
    l==='collision'?[['Blocked cell',colors.blocked],['Unblocked cell',colors.clear]]:
      isBiomePreviewLayer(l)?REGION_BIOMES.map((name,i)=>[name,REGION_BIOME_PALETTE[i]!] as [string,readonly number[]]):
      l==='terrain'?[]:[['River reservation',colors.river],['Lake core',colors.lake],
        ['Partial lake reservation',colors.shore],['Steep ground',colors.steep],
        ...(l==='crossings'?[['Bridge deck',colors.deck],['Graded pass',colors.pass]] as [string,readonly number[]][]:[])];
  legend.replaceChildren();
  for(const [name,rgb] of entries){
    const item=document.createElement('span'),swatch=document.createElement('span');
    swatch.className='swatch';swatch.style.backgroundColor='rgb('+rgb.join(',')+')';
    item.append(swatch,document.createTextNode(name));legend.append(item);
  }
  if(l==='corruption'){
    const item=document.createElement('span'),swatch=document.createElement('span');
    swatch.className='swatch';swatch.style.backgroundColor='rgb('+REGION_CORRUPTION_COLOR.join(',')+')';
    item.append(swatch,document.createTextNode('Corruption (strongest local source)'));legend.append(item);
    legend.append(document.createTextNode('Diamond markers: explicit synthetic sources; water remains uncorrupted.'));
  }
  if(l==='biome-blend')legend.append(document.createTextNode('Weighted land colors + hillshade; exact reserved water.'));
  if(sites.value!=='none')legend.append(document.createTextNode('Amber dots: '+sites.value+' sample centers; not footprints or routes.'));
  if(raster)legend.append(document.createTextNode('Ground height '+raster.minElevation.toFixed(1)+'–'+raster.maxElevation.toFixed(1)));
}
function draw(): void {
  if(!raster||!metadata)return;
  const r=raster,m=metadata;
  const scale=Math.min(1320/r.width,840/r.height);
  map.width=Math.max(1,Math.round(r.width*scale));map.height=Math.max(1,Math.round(r.height*scale));
  const sx=map.width/r.width,sy=map.height/r.height;
  const displayWidth=Math.max(1,map.clientWidth),displayHeight=Math.max(1,map.clientHeight);
  lastDisplayWidth=displayWidth;lastDisplayHeight=displayHeight;
  const screenX=displayWidth/r.width,screenY=displayHeight/r.height;
  ctx.setTransform(sx,0,0,sy,0,0);ctx.imageSmoothingEnabled=false;
  // Draw at owning cell size, not scaled to the clipped region extent.
  ctx.save();ctx.beginPath();ctx.rect(0,0,r.width,r.height);ctx.clip();
  ctx.drawImage(buffer,0,0,r.columns*r.cellSize,r.rows*r.cellSize);
  if(rivers.checked){
    ctx.lineWidth=1.15/sx;
    for(const supported of [true,false]){
      ctx.beginPath();ctx.strokeStyle=supported?'#70d5d4':'#e3b46e';
      for(const river of m.rivers)if(river.supported===supported){
        ctx.moveTo(river.start.x,river.start.y);ctx.lineTo(river.end.x,river.end.y);
      }
      ctx.stroke();
    }
  }
  if(samples.checked){
    const g=m.connectivity;
    // Keep diagnostic samples legible without painting over most terrain.
    const dotPx=Math.min(2,g.sampleSize*Math.min(screenX,screenY)*.3);
    ctx.globalAlpha=.72;
    for(let i=0;i<g.labels.length;i++){
      const id=g.labels[i]!;if(id<0)continue;
      const x=i%g.columns*g.sampleSize,y=Math.floor(i/g.columns)*g.sampleSize;
      ctx.fillStyle=id===g.largestComponent?'#94de96':'#e1a3ef';
      ctx.fillRect(x+Math.min(g.sampleSize,r.width-x)/2-dotPx/(2*screenX),
        y+Math.min(g.sampleSize,r.height-y)/2-dotPx/(2*screenY),dotPx/screenX,dotPx/screenY);
    }
    ctx.globalAlpha=1;
  }
  if(sites.value!=='none'){
    const g=m.connectivity,bit=REGION_SITE_FLAGS[sites.value as RegionSiteKind];
    const dotPx=Math.min(3,g.sampleSize*Math.min(screenX,screenY)*.45);
    ctx.globalAlpha=.85;ctx.fillStyle='#ffcb6b';
    for(let i=0;i<m.siteFlags.length;i++)if(m.siteFlags[i]!&bit){
      const x=i%g.columns*g.sampleSize,y=Math.floor(i/g.columns)*g.sampleSize;
      ctx.fillRect(x+Math.min(g.sampleSize,r.width-x)/2-dotPx/(2*screenX),
        y+Math.min(g.sampleSize,r.height-y)/2-dotPx/(2*screenY),dotPx/screenX,dotPx/screenY);
    }
    ctx.globalAlpha=1;
  }
  map.dataset.sites=sites.value;
  if(installedLayer==='crossings'||isBiomePreviewLayer(installedLayer)){
    ctx.lineWidth=1.5/sx;
    ctx.strokeStyle='#ffdc9a';for(const f of m.decks)ctx.strokeRect(f.x,f.y,f.width,f.height);
    ctx.strokeStyle='#c2f6b8';for(const f of m.passes)ctx.strokeRect(f.x,f.y,f.width,f.height);
  }
  // CSS-pixel labels and markers remain readable at narrow display sizes,
  // regardless of the fixed-resolution backing canvas.
  ctx.restore();ctx.setTransform(map.width/displayWidth,0,0,map.height/displayHeight,0,0);
  if(anchors.checked)for(const a of m.anchors){
    const x=a.resolved.x*screenX,y=a.resolved.y*screenY,px=a.requested.x*screenX,py=a.requested.y*screenY;
    ctx.lineWidth=1.5;ctx.strokeStyle='#f8e6ab';
    if(a.displacement>0){ctx.strokeRect(px-3,py-3,6,6);ctx.beginPath();ctx.moveTo(px,py);ctx.lineTo(x,y);ctx.stroke();}
    ctx.beginPath();ctx.arc(x,y,4.5,0,Math.PI*2);ctx.fillStyle='#ffdf8a';ctx.fill();
    ctx.strokeStyle='#24251e';ctx.stroke();
    ctx.font='12px system-ui';ctx.lineWidth=3;ctx.strokeStyle='#151916';
    const labelWidth=ctx.measureText(a.id).width;
    const labelX=Math.max(3,Math.min(displayWidth-labelWidth-3,x+8));
    const labelY=y<18?y+18:y-6;
    ctx.strokeText(a.id,labelX,labelY);ctx.fillStyle='#fff3d4';ctx.fillText(a.id,labelX,labelY);
  }
  if(installedLayer==='corruption')for(const source of m.corruptionSources){
    const x=source.point.x*screenX,y=source.point.y*screenY;
    ctx.beginPath();ctx.moveTo(x,y-6);ctx.lineTo(x+6,y);ctx.lineTo(x,y+6);ctx.lineTo(x-6,y);ctx.closePath();
    ctx.fillStyle='#d5a5f2';ctx.strokeStyle='#2e1639';ctx.lineWidth=1.5;ctx.fill();ctx.stroke();
  }
  if(selectedPoint){ctx.strokeStyle='#fff';ctx.lineWidth=1.5;ctx.beginPath();
    ctx.arc(selectedPoint.x*screenX,selectedPoint.y*screenY,6,0,Math.PI*2);ctx.stroke();}
  ctx.setTransform(1,0,0,1,0,0);
}
function installRaster(r: PreviewRaster,l: RegionPreviewLayer,m: PreviewRasterMetrics): void {
  installedLayer=l;raster=r;buffer.width=r.columns;buffer.height=r.rows;
  pixels.putImageData(new ImageData(r.rgba,r.columns,r.rows),0,0);drawLegend();draw();
  firstPaintMs??=performance.now()-generationStarted;
  map.dataset.layer=l;map.dataset.generation=String(generation);
  const perf=metadata!.metrics;
  metrics.textContent=['Worker generation: '+perf.generationMs.toFixed(1)+' ms',
    'First canvas draw: '+firstPaintMs.toFixed(1)+' ms',
    'Raster generation: '+m.rasterMs.toFixed(1)+' ms',
    'Raster bytes: '+m.rasterBytes,'Height vertices: '+perf.vertexCount,
    'Surface cells: '+perf.cellCount,'Barrier rectangles: '+perf.barrierCount,
    'Biome derivation: '+perf.biomeMs.toFixed(1)+' ms','Site suitability: '+perf.suitabilityMs.toFixed(1)+' ms','Corruption derivation: '+perf.corruptionMs.toFixed(1)+' ms'].join('\n');
  status.dataset.state='accepted';status.setAttribute('aria-busy','false');
}
function attemptText(attempts: PreviewMetadata['attempts']): string {
  return attempts.map(a=>'Attempt '+(a.index+1)+': '+a.seed+' / '+(a.failure??'accepted')+
    (a.placementFailure?' ('+a.placementFailure+')':'')+' / '+a.components+' components / '+a.isolated+' isolated samples').join('\n');
}
function generate(): void {
  worker?.terminate();clearMap();generation++;firstPaintMs=undefined;generationStarted=performance.now();
  status.dataset.state='generating';status.setAttribute('aria-busy','true');
  status.textContent='Generating candidate…';details.textContent='Computing refined terrain, drainage, crossings and anchor placement.';
  const current=new Worker(new URL('./regionPreview.worker.ts',import.meta.url),{type:'module'});
  worker=current;
  current.onerror=event=>{if(worker!==current)return;clearMap();status.dataset.state='error';status.setAttribute('aria-busy','false');status.textContent='Preview worker failed.';
    details.textContent=event.message;current.terminate();worker=undefined;};
  current.onmessage=(event: MessageEvent<PreviewResponse>)=>{
    if(worker!==current)return;
    const msg=event.data;
    if(msg.kind==='error'){clearMap();status.dataset.state='error';status.setAttribute('aria-busy','false');status.textContent='Generation or preview failed.';details.textContent=msg.message;
      current.terminate();worker=undefined;}
    else if(msg.kind==='rejected'){clearMap();status.dataset.state='rejected';status.setAttribute('aria-busy','false');status.textContent='Rejected: '+msg.reason;details.textContent=attemptText(msg.attempts);metrics.textContent='Worker generation: '+msg.generationMs.toFixed(1)+' ms (rejected)';}
    else if(msg.kind==='accepted'){
      metadata=msg.metadata;layer.disabled=false;sites.disabled=false;const m=metadata,s=m.summary;
      status.textContent='Accepted candidate · attempt '+(m.selectedAttempt+1)+' · '+m.connectivity.count+' sampled components';
      details.textContent='World seed: '+m.worldSeed+'\nTerrain seed: '+m.terrainSeed+'\n\n'+attemptText(m.attempts)+
        '\n\n'+Object.entries(s).map(([k,v])=>k+': '+v).join('\n')+
        '\n\n'+m.anchors.map(a=>a.id+': '+a.resolved.x+', '+a.resolved.y+' (shift '+a.displacement.toFixed(1)+')').join('\n')+
        '\n\nBiome coverage:\n'+m.biomeCoverage.map(c=>c.biome+': '+(c.fraction*100).toFixed(2)+'% ('+c.patchCount+' patches)').join('\n')+
        '\n\nSite sample counts (largest navigation component / all):\n'+m.suitabilityCoverage.map(c=>c.kind+': '+c.mainComponentSampleCount+' / '+c.sampleCount+' ('+c.patchCount+' patches)').join('\n')+
        '\n\nCorruption (synthetic sources):\n'+m.corruptionSources.map(a=>a.id+' / '+a.kind+' @ '+a.point.x+', '+a.point.y+' (radius '+a.radius+', strength '+a.strength+')').join('\n')+
        '\n'+m.skippedCorruptionSources.map(a=>'Skipped: '+a).join('\n')+
        '\n'+m.corruptionCoverage.map(c=>c.band+': '+(c.area/(m.corruptionCoverage.reduce((sum,v)=>sum+v.area,0))*100).toFixed(2)+'%').join('\n')+
        '\n'+m.corruptionEvidence.map(a=>a.id+': '+a.influencedCellCount+' influenced cells, dominant area '+a.dominantArea).join('\n');
      if(msg.layer===layerValue())installRaster(msg.raster,msg.layer,msg.rasterMetrics);else send({kind:'layer',layer:layerValue()});
    }else if(msg.kind==='raster'&&msg.layer===layerValue())installRaster(msg.raster,msg.layer,msg.rasterMetrics);
    else if(msg.kind==='point'&&msg.id===inspection){
      const p=msg.info;
      point.textContent=p?Object.entries(p).map(([k,v])=>k+': '+(typeof v==='number'&&!Number.isInteger(v)?v.toFixed(3):JSON.stringify(v))).join('\n'):'Outside owning surface.';
    }
  };
  send({kind:'generate',seed:seed.valueAsNumber,tolerance:tolerance.valueAsNumber,
    resolution:Number(resolution.value) as 10|20|40,layer:layerValue()});
}
form.addEventListener('submit',event=>{event.preventDefault();if(form.reportValidity())generate();});
layer.addEventListener('change',()=>send({kind:'layer',layer:layerValue()}));
for(const control of [anchors,rivers,samples])control.addEventListener('change',draw);
sites.addEventListener('change',()=>{drawLegend();draw();});
const resize=new ResizeObserver(()=>{
  if(raster&&(map.clientWidth!==lastDisplayWidth||map.clientHeight!==lastDisplayHeight))draw();
});
resize.observe(map);
map.addEventListener('click',event=>{
  if(!raster)return;const rect=map.getBoundingClientRect();
  const x=(event.clientX-rect.left-map.clientLeft)/map.clientWidth*raster.width;
  const y=(event.clientY-rect.top-map.clientTop)/map.clientHeight*raster.height;
  if(x<0||y<0||x>=raster.width||y>=raster.height)return;
  selectedPoint={x,y};draw();point.textContent='Inspecting '+x.toFixed(1)+', '+y.toFixed(1);
  send({kind:'inspect',id:++inspection,point:selectedPoint});
});
generate();
