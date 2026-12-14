// MIT — opaque native rig raster staging. Preserve scan-converter coverage,
// layer order and exact RGBA values while replacing many canvas calls with one.
type PaintSink=Pick<CanvasRenderingContext2D,'fillStyle'|'fillRect'>;
const littleEndian=new Uint8Array(new Uint32Array([1]).buffer)[0]===1;
function packedOpaque(color:string):number{
  // All authored rig palettes (including pixelTone) are opaque #RRGGBB.
  // Reject unsupported paint rather than silently changing its pixels.
  if(!/^#[0-9a-f]{6}$/i.test(color))throw new Error('Invalid opaque rig color: '+color);
  const c=Number.parseInt(color.slice(1),16),r=c>>>16,g=(c>>>8)&255,b=c&255;
  return littleEndian?(0xff000000|(b<<16)|(g<<8)|r)>>>0:((r<<24)|(g<<16)|(b<<8)|255)>>>0;
}
export function createRigRasterBuffer(ctx:Pick<CanvasRenderingContext2D,'createImageData'|'putImageData'>,
  width:number,height:number,cellWidth:number,cellHeight:number){
  const image=ctx.createImageData(width,height);
  const pixels=new Uint32Array(image.data.buffer,image.data.byteOffset,image.data.byteLength/4);
  const palette=new Map<string,number>();
  let ox=0,oy=0,color=0,style:CanvasRenderingContext2D['fillStyle']='#000000';
  const sink:PaintSink={
    get fillStyle(){return style;},
    set fillStyle(value){
      if(value===style&&color!==0)return;
      if(typeof value!=='string')throw new Error('Rig raster requires opaque colors');
      style=value;
      let packed=palette.get(value);
      if(packed===undefined){packed=packedOpaque(value);palette.set(value,packed);}
      color=packed;
    },
    fillRect(x,y,w,h){
      // The owning scan converter already clips spans to one native cell.
      // Keep that invariant here as a hard boundary even for future callers.
      const left=Math.max(0,x),right=Math.min(cellWidth,x+w);
      const top=Math.max(0,y),bottom=Math.min(cellHeight,y+h);
      if(right<=left||bottom<=top)return;
      for(let row=top;row<bottom;row++){
        const start=(oy+row)*width+ox;
        pixels.fill(color,start+left,start+right);
      }
    }
  };
  return {
    sink,
    selectCell(column:number,row:number){ox=column*cellWidth;oy=row*cellHeight;},
    copyCell(sourceColumn:number,targetColumn:number,row:number){
      const sx=sourceColumn*cellWidth,tx=targetColumn*cellWidth;
      for(let y=row*cellHeight;y<(row+1)*cellHeight;y++){
        const start=y*width;
        pixels.copyWithin(start+tx,start+sx,start+sx+cellWidth);
      }
    },
    upload(){ctx.putImageData(image,0,0);}
  };
}
