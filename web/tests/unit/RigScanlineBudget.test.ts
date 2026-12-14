// MIT — pixel-center parity oracle and work-count regression for native scanlines.
import {describe,expect,it,vi} from 'vitest';
import {createRigPixelPainter,point,type RigPoint} from '../../src/game/phaser/rigPixelPainter';

const W=96,H=112;
function canvas(){
  const pixels=new Uint8Array(W*H);
  const ctx={fillStyle:'#ffffff',fillRect(x:number,y:number,w:number,h:number){
    if(![x,y,w,h].every(Number.isInteger)||x<0||y<0||x+w>W||y+h>H||w<=0||h<=0)throw Error('Escaped native cell');
    for(let j=y;j<y+h;j++)pixels.fill(1,j*W+x,j*W+x+w);
  }};
  return {pixels,ctx};
}
// Independent parity check at pixel centers using the original intersection
// arithmetic, including vertex ties. Neither merged spans nor sorting needed.
function oracle(points:readonly RigPoint[],collapse:number){
  const vertices=points.map(p=>({x:p.x*2,y:(50.5+(p.y-50.5)*collapse)*2}));
  const pixels=new Uint8Array(W*H);
  if(points.length<3)return pixels;
  for(let y=0;y<H;y++){
    const scan=y+.5,crossings:number[]=[];
    for(let i=0;i<vertices.length;i++){
      const a=vertices[i]!,b=vertices[(i+1)%vertices.length]!;
      if((a.y<=scan&&b.y>scan)||(b.y<=scan&&a.y>scan))
        crossings.push(a.x+(scan-a.y)*(b.x-a.x)/(b.y-a.y));
    }
    for(let x=0;x<W;x++){
      const count=crossings.filter(c=>c<=x+.5).length;
      // Authored closed polygons always have an even number of crossings.
      pixels[y*W+x]=count%2;
    }
  }
  return pixels;
}
describe('#399 P3b native scanline budget',()=>{
  it('does not sort crossing arrays for the common convex two-edge spans',()=>{
    const {ctx}=canvas(),p=createRigPixelPainter(ctx,48,56);
    const sort=vi.spyOn(Array.prototype,'sort');
    let calls=0;
    try{
      p.poly('#ffffff',[point(5,3),point(32,3),point(32,44),point(5,44)]);
      p.ellipse('#ffffff',24,28,8,11);
      p.limb('#ffffff',point(10,11),point(33,43),3,5);
      calls=sort.mock.calls.length;
    }finally{sort.mockRestore();}
    expect(calls,'two-edge scans need no generic sort').toBe(0);
  });
  it('matches exact coverage for concave, self-crossing, clipped, reversed and collapsed shapes',()=>{
    const shapes=[
      [[.25,.25],[47.75,.25],[47.75,55.75],[.25,55.75]],
      [[-4,-3],[31.25,8.75],[49,22],[22,40],[-8,36]],
      [[5,5],[42,5],[42,48],[31,48],[31,16],[16,16],[16,48],[5,48]],
      [[6,6],[41,45],[8,43],[45,7]],
      [[-4,9],[18,9],[18,9],[22,29],[17,46],[-4,46]],
      [[0,0],[.25,.25],[0,.5]],
      [[12,12],[12,12],[12,12]],
      [[1,1],[3,3]]
    ].map(a=>a.map(([x,y])=>point(x!,y!)));
    let state=123456;
    const random=()=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return state/4294967296;};
    for(let k=0;k<40;k++){
      const n=3+k%14;
      shapes.push(Array.from({length:n},()=>point(Math.round((random()*68-10)*4)/4,Math.round((random()*76-10)*4)/4)));
    }
    for(const shape of shapes)for(const collapse of [1,.84,.62,.38])for(const vertices of [shape,[...shape].reverse()]){
      const {pixels,ctx}=canvas();
      createRigPixelPainter(ctx,48,56,collapse).poly('#ffffff',vertices);
      expect(Buffer.compare(Buffer.from(pixels),Buffer.from(oracle(vertices,collapse)))).toBe(0);
    }
  },30000);
});
