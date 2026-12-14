// MIT — integer native-pixel scan conversion, independent of browser antialias.
// All inputs use logical pixel positions; output stays inside one 2x atlas cell.
export interface RigPoint{readonly x:number;readonly y:number}
export const point=(x:number,y:number):RigPoint=>({x,y});
export const offset=(p:RigPoint,x:number,y:number):RigPoint=>point(p.x+x,p.y+y);
export interface RigPixelPainter{
  poly(color:string,points:readonly RigPoint[]):void;
  ellipse(color:string,cx:number,cy:number,rx:number,ry:number):void;
  limb(color:string,a:RigPoint,b:RigPoint,radiusA:number,radiusB:number):void;
  rect(color:string,x:number,y:number,w:number,h:number):void;
}
const circle=Array.from({length:16},(_,i)=>[Math.cos(i*Math.PI/8),Math.sin(i*Math.PI/8)] as const);
export function createRigPixelPainter(ctx:Pick<CanvasRenderingContext2D,'fillStyle'|'fillRect'>,
  width:number,height:number,collapse=1):RigPixelPainter{
  const w=width*2,h=height*2;
  const py=(y:number)=>(50.5+(y-50.5)*collapse)*2;
  const span=(x:number,y:number,r:number,b:number)=>{
    const l=Math.max(0,Math.min(w,x)),t=Math.max(0,Math.min(h,y));
    const right=Math.max(0,Math.min(w,r)),bottom=Math.max(0,Math.min(h,b));
    if(right>l&&bottom>t)ctx.fillRect(l,t,right-l,bottom-t);
  };
  function rect(color:string,x:number,y:number,rw:number,rh:number){
    ctx.fillStyle=color;
    span(Math.round(x*2),Math.round(py(y)),Math.round((x+rw)*2),Math.round(py(y+rh)));
  }
  function poly(color:string,points:readonly RigPoint[]){
    if(points.length<3)return;
    const vertices=points.map(p=>({x:p.x*2,y:py(p.y)}));
    let minY=Infinity,maxY=-Infinity;
    const edges:{x:number;y:number;dx:number;dy:number;low:number;high:number}[]=[];
    for(let i=0;i<vertices.length;i++){
      const a=vertices[i]!,b=vertices[(i+1)%vertices.length]!;
      minY=Math.min(minY,a.y);maxY=Math.max(maxY,a.y);
      if(a.y!==b.y)edges.push({x:a.x,y:a.y,dx:b.x-a.x,dy:b.y-a.y,low:Math.min(a.y,b.y),high:Math.max(a.y,b.y)});
    }
    const top=Math.max(0,Math.ceil(minY-.5));
    const bottom=Math.min(h,Math.ceil(maxY-.5));
    // Reuse crossings for the polygon; convex shapes need no generic sort.
    const crossings:number[]=[];
    ctx.fillStyle=color;
    // Merge consecutive equal spans; tapered/curved edges are integer steps.
    let pending:{l:number;r:number;y:number;b:number}|undefined;
    const flush=()=>{if(pending){span(pending.l,pending.y,pending.r,pending.b);pending=undefined;}};
    for(let y=top;y<bottom;y++){
      const scan=y+.5;
      crossings.length=0;
      for(let i=0;i<edges.length;i++){
        const edge=edges[i]!;
        // Preserve the original directed-edge arithmetic and half-open rule.
        if(edge.low<=scan&&edge.high>scan)
          crossings.push(edge.x+(scan-edge.y)*edge.dx/edge.dy);
      }
      if(crossings.length===2){
        const a=crossings[0]!,b=crossings[1]!;
        const l=Math.max(0,Math.ceil(Math.min(a,b)-.5)),r=Math.min(w,Math.ceil(Math.max(a,b)-.5));
        if(r<=l){flush();continue;}
        if(pending&&pending.l===l&&pending.r===r&&pending.b===y)pending.b++;
        else{flush();pending={l,r,y,b:y+1};}
      }else{
        flush();
        if(crossings.length>2)crossings.sort((a,b)=>a-b);
        for(let i=0;i+1<crossings.length;i+=2)
          span(Math.ceil(crossings[i]!-.5),y,Math.ceil(crossings[i+1]!-.5),y+1);
      }
    }
    flush();
  }
  function ellipse(color:string,cx:number,cy:number,rx:number,ry:number){
    if(rx<=0||ry<=0)return;
    poly(color,circle.map(([x,y])=>point(cx+x*rx,cy+y*ry)));
  }
  function limb(color:string,a:RigPoint,b:RigPoint,ra:number,rb:number){
    if(ra<=0||rb<=0)return;
    const dx=b.x-a.x,dy=b.y-a.y;
    if(Math.hypot(dx,dy)<.1){ellipse(color,a.x,a.y,Math.max(ra,rb),Math.max(ra,rb));return;}
    const angle=Math.atan2(dy,dx),vertices:RigPoint[]=[];
    for(let i=0;i<=6;i++){
      const t=angle+Math.PI/2+i*Math.PI/6;
      vertices.push(point(a.x+Math.cos(t)*ra,a.y+Math.sin(t)*ra));
    }
    for(let i=0;i<=6;i++){
      const t=angle-Math.PI/2+i*Math.PI/6;
      vertices.push(point(b.x+Math.cos(t)*rb,b.y+Math.sin(t)*rb));
    }
    poly(color,vertices);
  }
  return {poly,ellipse,limb,rect};
}
