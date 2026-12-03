import type { Point } from '../core/types';

export interface Obstacle { id: string; x: number; y: number; width: number; height: number }
export const WORLD_WIDTH = 2200;
export const WORLD_HEIGHT = 1400;
export const ACTOR_RADIUS = 18;
export const OBSTACLES: readonly Obstacle[] = [
  { id: 'shrine', x: 988, y: 320, width: 88, height: 91 },
  { id: 'collapsed-wall', x: 470, y: 715, width: 230, height: 58 },
  { id: 'fallen-tower', x: 1260, y: 575, width: 86, height: 220 },
  { id: 'north-barricade', x: 270, y: 215, width: 190, height: 70 }
];
/** Immutable local XY bounds. No dependency on a global world instance. */
export interface ZoneBounds { readonly width: number; readonly height: number }
const MAX_NAVIGATION_CELLS = 100_000;
const MAX_ZONE_AXIS = 20_000;
const OBSTACLE_BIN_SIZE = 160;
const MIN_INDEXED_OBSTACLES = 32;

function createObstacleIndex(bounds: ZoneBounds, obstacles: readonly Obstacle[]) {
  if (obstacles.length < MIN_INDEXED_OBSTACLES || !Object.isFrozen(obstacles)) return undefined;
  const columns = Math.ceil(bounds.width / OBSTACLE_BIN_SIZE);
  const rows = Math.ceil(bounds.height / OBSTACLE_BIN_SIZE);
  const bins: Obstacle[][] = [];
  const broad: Obstacle[] = [];
  for (const wall of obstacles) {
    if (!wall || !Object.isFrozen(wall) || !['x', 'y', 'width', 'height'].every(key =>
      Number.isFinite(Object.getOwnPropertyDescriptor(wall, key)?.value)) ||
      wall.width < 0 || wall.height < 0 ||
      !Number.isFinite(wall.x + wall.width) || !Number.isFinite(wall.y + wall.height)) return undefined;

    const firstX = Math.max(0, Math.floor(wall.x / OBSTACLE_BIN_SIZE));
    const firstY = Math.max(0, Math.floor(wall.y / OBSTACLE_BIN_SIZE));
    const lastX = Math.min(columns - 1, Math.floor((wall.x + wall.width) / OBSTACLE_BIN_SIZE));
    const lastY = Math.min(rows - 1, Math.floor((wall.y + wall.height) / OBSTACLE_BIN_SIZE));
    if (firstX > lastX || firstY > lastY) continue;
    if ((lastX - firstX + 1) * (lastY - firstY + 1) > columns + rows) {
      broad.push(wall);
      continue;
    }
    for (let y = firstY; y <= lastY; y++) {
      for (let x = firstX; x <= lastX; x++) {
        (bins[y * columns + x] ??= []).push(wall);
      }
    }
  }
  return (left: number, top: number, right: number, bottom: number,
    intersects: (wall: Obstacle) => boolean): boolean => {
    const firstX = Math.min(columns - 1, Math.max(0, Math.floor(left / OBSTACLE_BIN_SIZE)));
    const firstY = Math.min(rows - 1, Math.max(0, Math.floor(top / OBSTACLE_BIN_SIZE)));
    const lastX = Math.min(columns - 1, Math.floor(right / OBSTACLE_BIN_SIZE));
    const lastY = Math.min(rows - 1, Math.floor(bottom / OBSTACLE_BIN_SIZE));
    if ((lastX - firstX + 1) * (lastY - firstY + 1) >= obstacles.length) return obstacles.some(intersects);
    if (broad.some(intersects)) return true;
    for (let y = firstY; y <= lastY; y++) {
      for (let x = firstX; x <= lastX; x++) {
        if (bins[y * columns + x]?.some(intersects)) return true;
      }
    }
    return false;
  };
}

/** The original navigation algorithms scoped to one area, without changing
 * the existing legacy wrappers. Independent region and dungeon instances
 * can coexist. Grid allocations are bounded before any search. */
export function createZoneNavigation(dimensions: ZoneBounds,
  defaultObstacles: readonly Obstacle[] = []) {
  if (!dimensions || !Number.isSafeInteger(dimensions.width)
    || !Number.isSafeInteger(dimensions.height)
    || dimensions.width <= 0 || dimensions.height <= 0
    || dimensions.width > MAX_ZONE_AXIS || dimensions.height > MAX_ZONE_AXIS
    || Math.ceil(dimensions.width / 40) * Math.ceil(dimensions.height / 40) > MAX_NAVIGATION_CELLS) {
    throw new RangeError('Invalid navigation zone bounds');
  }
  const { width, height } = dimensions;
  const bounds: ZoneBounds = Object.freeze({ width, height });
  const CELL = 40;
  const COLS = Math.ceil(width / CELL);
  const ROWS = Math.ceil(height / CELL);
  const KEY = (x: number, y: number): number => y * COLS + x;
  const indexedObstacles = createObstacleIndex(bounds, defaultObstacles);

  function canOccupy(point: Point, radius = ACTOR_RADIUS, obstacles: readonly Obstacle[] = defaultObstacles): boolean {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return false;
    if (point.x < radius || point.y < radius
        || point.x > width - radius || point.y > height - radius) return false;
    const intersects = (wall: Obstacle): boolean => point.x + radius > wall.x
      && point.x - radius < wall.x + wall.width
      && point.y + radius > wall.y
      && point.y - radius < wall.y + wall.height;
    if (indexedObstacles && obstacles === defaultObstacles && Number.isFinite(radius) && radius >= 0) {
      return !indexedObstacles(point.x - radius, point.y - radius,
        point.x + radius, point.y + radius, intersects);
    }
    return !obstacles.some(intersects);
  }

  /** Collision-aware sliding, stepped so fast moves cannot tunnel through walls. */
  function moveActor(actor: Point, goal: Point, distance: number, radius = ACTOR_RADIUS, obstacles: readonly Obstacle[] = defaultObstacles): void {
    if (!(distance > 0) || !Number.isFinite(distance)) return;
    const dx = goal.x - actor.x, dy = goal.y - actor.y;
    const length = Math.hypot(dx, dy);
    if (length <= 0) return;
    const total = Math.min(distance, length);
    const steps = Math.max(1, Math.ceil(total / (radius * 0.6)));
    const sx = dx / length * total / steps;
    const sy = dy / length * total / steps;
    for (let i = 0; i < steps; i++) {
      if (canOccupy({ x: actor.x + sx, y: actor.y + sy }, radius, obstacles)) {
        actor.x += sx; actor.y += sy;
      } else if (canOccupy({ x: actor.x + sx, y: actor.y }, radius, obstacles)) {
        actor.x += sx;
      } else if (canOccupy({ x: actor.x, y: actor.y + sy }, radius, obstacles)) {
        actor.y += sy;
      }
    }
  }

  const center = (col: number, row: number): Point => ({ x: col * CELL + Math.min(CELL, width - col * CELL) / 2, y: row * CELL + Math.min(CELL, height - row * CELL) / 2 });
  function grid(point: Point): [number, number] {
    return [
      Math.max(0, Math.min(COLS - 1, Math.floor(point.x / CELL))),
      Math.max(0, Math.min(ROWS - 1, Math.floor(point.y / CELL)))
    ];
  }
  function lineClear(start: Point, end: Point, radius: number, obstacles: readonly Obstacle[]): boolean {
    const length = Math.hypot(end.x - start.x, end.y - start.y);
    const steps = Math.max(1, Math.ceil(length / 15));
    for (let i = 1; i <= steps; i++) {
      const ratio = i / steps;
      if (!canOccupy({ x: start.x + (end.x - start.x) * ratio, y: start.y + (end.y - start.y) * ratio }, radius, obstacles)) return false;
    }
    return true;
  }

  /** Combat projectiles require unblocked line of sight, independent of pathfinding. */
  function hasLineOfSight(
    from: Point, to: Point, obstacles: readonly Obstacle[] = defaultObstacles
  ): boolean {
    return canOccupy(from, 3, obstacles) && canOccupy(to, 3, obstacles)
      && lineClear(from, to, 3, obstacles);
  }

  /** Stable min-heap with the existing score/key ordering. Repeated sorting of
   * the entire frontier dominated multi-destination procedural validation. */
  class PathFrontier {
    private readonly entries: Array<{key:number;score:number}> = [];
    get length():number { return this.entries.length; }
    private before(a:{key:number;score:number},b:{key:number;score:number}):boolean {
      return a.score < b.score || (a.score===b.score && a.key<b.key);
    }
    push(entry:{key:number;score:number}):void {
      const a=this.entries; let i=a.length; a.push(entry);
      while(i>0){
        const p=(i-1)>>1;
        if(!this.before(entry,a[p]!))break;
        a[i]=a[p]!;i=p;
      }
      a[i]=entry;
    }
    pop():{key:number;score:number}|undefined {
      const a=this.entries,first=a[0],last=a.pop();
      if(!last||!a.length)return first;
      let i=0;
      while(i*2+1<a.length){
        let child=i*2+1;
        if(child+1<a.length&&this.before(a[child+1]!,a[child]!))child++;
        if(!this.before(a[child]!,last))break;
        a[i]=a[child]!;i=child;
      }
      a[i]=last;return first;
    }
  }

  /** Bounded, deterministic A* on the static walkability grid. */
  function findPath(from: Point, goal: Point, radius = ACTOR_RADIUS, obstacles: readonly Obstacle[] = defaultObstacles): Point[] {
    if (!canOccupy(goal, radius, obstacles)) return [];
    if (lineClear(from, goal, radius, obstacles)) return [{ ...goal }];
    const [startX, startY] = grid(from);
    const [endX, endY] = grid(goal);
    const start = KEY(startX, startY), end = KEY(endX, endY);
    const cost = new Float64Array(COLS * ROWS).fill(Infinity);
    const parent = new Int32Array(COLS * ROWS).fill(-1);
    const closed = new Uint8Array(COLS * ROWS);
    const frontier = new PathFrontier();
    // Query-local cache: collision arrays can change between calls.
    const walkability = new Uint8Array(COLS * ROWS);
    const walkable = (x:number,y:number):boolean => {
      const k=KEY(x,y);
      if(walkability[k]===0)walkability[k]=canOccupy(center(x,y),radius,obstacles)?1:2;
      return walkability[k]===1;
    };
    const heuristic = (x: number, y: number) => Math.hypot(x - endX, y - endY);
    cost[start] = 0;
    frontier.push({ key: start, score: heuristic(startX, startY) });
    let attempts = 0;
    while (frontier.length && attempts++ < COLS * ROWS * 5) {
      const current = frontier.pop()!.key;
      if (closed[current]) continue;
      if (current === end) {
        const points: Point[] = [];
        let node = end;
        while (node !== start && node !== -1) {
          points.push(center(node % COLS, Math.floor(node / COLS)));
          node = parent[node]!;
        }
        points.reverse();
        points.push({ ...goal });
        // Remove redundant route waypoints when line of sight exists.
        const reduced: Point[] = [];
        let anchor = from;
        for (let i = 0; i < points.length; i++) {
          if (i === points.length - 1 || !lineClear(anchor, points[i + 1]!, radius, obstacles)) {
            reduced.push(points[i]!);
            anchor = points[i]!;
          }
        }
        return reduced;
      }
      closed[current] = 1;
      const x = current % COLS, y = Math.floor(current / COLS);
      for (const [vx, vy] of [[-1, 0], [1, 0], [0, -1], [0, 1],
        [-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const nx = x + vx, ny = y + vy;
        if (nx < 0 || nx >= COLS || ny < 0 || ny >= ROWS) continue;
        const candidate = KEY(nx, ny);
        if (closed[candidate] || !walkable(nx,ny)) continue;
        if (vx !== 0 && vy !== 0 &&
          (!walkable(x+vx,y) || !walkable(x,y+vy))) continue;
        const updated = cost[current]! + Math.hypot(vx, vy);
        if (updated >= cost[candidate]!) continue;
        cost[candidate] = updated;
        parent[candidate] = current;
        frontier.push({ key: candidate, score: updated + heuristic(nx, ny) });
      }
    }
    return [];
  }

  /** Continuous swept actor square. Sampling alone can miss a short crossing
   * at an expanded obstacle corner; mere boundary contact remains walkable. */
  function movementSegmentClear(from:Point,to:Point,obstacles:readonly Obstacle[],radius=ACTOR_RADIUS):boolean{
    if(!canOccupy(from,radius,obstacles)||!canOccupy(to,radius,obstacles))return false;
    const start=[from.x,from.y],delta=[to.x-from.x,to.y-from.y];
    const intersects=(wall:Obstacle):boolean=>{
      const lower=[wall.x-radius,wall.y-radius];
      const upper=[wall.x+wall.width+radius,wall.y+wall.height+radius];
      let enter=0,exit=1;
      for(let axis=0;axis<2;axis++){
        const p=start[axis]!,d=delta[axis]!,lo=lower[axis]!,hi=upper[axis]!;
        if(d===0){
          if(p<=lo||p>=hi){enter=1;exit=0;break;}
        }else{
          const a=(lo-p)/d,b=(hi-p)/d;
          enter=Math.max(enter,Math.min(a,b));
          exit=Math.min(exit,Math.max(a,b));
          if(enter>=exit)break;
        }
      }
      return enter<exit;
    };
    if(indexedObstacles&&obstacles===defaultObstacles&&Number.isFinite(radius)&&radius>=0){
      return !indexedObstacles(Math.min(from.x,to.x)-radius,Math.min(from.y,to.y)-radius,
        Math.max(from.x,to.x)+radius,Math.max(from.y,to.y)+radius,intersects);
    }
    return !obstacles.some(intersects);
  }

  /** Runtime route: the generation grid is deliberately unchanged. Validate every
   * segment from the real actor (which need not be at a cell center). If a coarse
   * path would cross a corner, seed A* from reachable neighboring centers and
   * connect the exact destination only by an unobstructed swept segment. */
  function findMovementPath(from:Point,goal:Point,radius=ACTOR_RADIUS,obstacles:readonly Obstacle[]=defaultObstacles):Point[]{
    if(!canOccupy(from,radius,obstacles)||!canOccupy(goal,radius,obstacles))return [];
    const clear=(a:Point,b:Point)=>movementSegmentClear(a,b,obstacles,radius);
    if(clear(from,goal))return [{...goal}];
    const coarse=findPath(from,goal,radius,obstacles);
    if(coarse.length&&coarse.every((p,i)=>clear(i===0?from:coarse[i-1]!,p)))return coarse;
    const count=COLS*ROWS,cost=new Float64Array(count).fill(Infinity),parent=new Int32Array(count).fill(-1);
    const closed=new Uint8Array(count),frontier=new PathFrontier();
    const heuristic=(p:Point)=>Math.hypot(p.x-goal.x,p.y-goal.y)/CELL;
    const [sx,sy]=grid(from);
    for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
      const x=sx+dx,y=sy+dy;
      if(x<0||x>=COLS||y<0||y>=ROWS)continue;
      const p=center(x,y);if(!clear(from,p))continue;
      const k=KEY(x,y);cost[k]=Math.hypot(p.x-from.x,p.y-from.y)/CELL;
      frontier.push({key:k,score:cost[k]!+heuristic(p)});
    }
    while(frontier.length){
      const key=frontier.pop()!.key;if(closed[key])continue;closed[key]=1;
      const x=key%COLS,y=Math.floor(key/COLS),p=center(x,y);
      if(heuristic(p)<=2&&clear(p,goal)){
        const points:Point[]=[];
        for(let node=key;node>=0;node=parent[node]!)points.push(center(node%COLS,Math.floor(node/COLS)));
        points.reverse();points.push({...goal});
        const reduced:Point[]=[];let anchor=from;
        for(let i=0;i<points.length;i++){
          if(i===points.length-1||!clear(anchor,points[i+1]!)){reduced.push(points[i]!);anchor=points[i]!;}
        }
        return reduced;
      }
      for(const [dx,dy] of [[-1,0],[1,0],[0,-1],[0,1],[-1,-1],[-1,1],[1,-1],[1,1]] as const){
        const nx=x+dx,ny=y+dy;if(nx<0||nx>=COLS||ny<0||ny>=ROWS)continue;
        const k=KEY(nx,ny),next=center(nx,ny),updated=cost[key]!+Math.hypot(dx,dy);
        if(closed[k]||updated>=cost[k]!||!clear(p,next))continue;
        cost[k]=updated;parent[k]=key;frontier.push({key:k,score:updated+heuristic(next)});
      }
    }
    return [];
  }

  /** Route to a usable reach position even when the exact item coordinate is blocked. */
  function findPickupPath(
    from: Point, loot: Point, range: number, obstacles: readonly Obstacle[],
    requireSight = false
  ): Point[] {
    if (!canOccupy(from, ACTOR_RADIUS, obstacles) || !Number.isFinite(loot.x)
      || !Number.isFinite(loot.y) || !Number.isFinite(range) || range <= 0
      || (Math.hypot(from.x - loot.x, from.y - loot.y) <= range
        && (!requireSight || hasLineOfSight(from, loot, obstacles)))) return [];
    const validGoal = (point: Point): boolean => canOccupy(point, ACTOR_RADIUS, obstacles)
      && Math.hypot(point.x - loot.x, point.y - loot.y) <= range
      && (!requireSight || hasLineOfSight(point, loot, obstacles));
    const angle = Math.atan2(from.y - loot.y, from.x - loot.x);
    const offset = Math.max(0, range - 4);
    const destinations = [0, -1, 1, -2, 2, -3, 3, 4].map(turn => ({
      x: loot.x + Math.cos(angle + turn * Math.PI / 4) * offset,
      y: loot.y + Math.sin(angle + turn * Math.PI / 4) * offset
    }));
    for (const destination of [...destinations, loot]) {
      if (!validGoal(destination)) continue;
      const path = findPath(from, destination, ACTOR_RADIUS, obstacles);
      if (path.length && path.every((point, index) =>
        movementSegmentClear(index === 0 ? from : path[index - 1]!, point, obstacles))) return path;
    }

    // A loot drop can be within reach of a narrow strip at a wall even when
    // its center and all the first eight approach samples are blocked. The
    // coarse A* may also have a blocked start/end cell center. Search once
    // from actually reachable grid centers, and finish at a clear point
    // inside pickup range, not necessarily at the dropped item's coordinates.
    const approaches = [loot, ...destinations];
    for (const radius of [Math.max(0, range - 0.5), range / 2]) {
      for (let turn = 0; turn < 16; turn++) {
        approaches.push({
          x: loot.x + Math.cos(angle + turn * Math.PI / 8) * radius,
          y: loot.y + Math.sin(angle + turn * Math.PI / 8) * radius
        });
      }
    }
    const usable = approaches.filter(validGoal);
    const finish = (point: Point): Point | undefined => {
      if (validGoal(point)) return point;
      return usable.find(goal => Math.hypot(point.x - goal.x, point.y - goal.y) <= CELL * 2
        && movementSegmentClear(point, goal, obstacles));
    };
    const direct = usable.find(goal => movementSegmentClear(from, goal, obstacles));
    if (direct) return [{ ...direct }];
    const parent = new Int32Array(COLS * ROWS).fill(-2);
    const queue: number[] = [];
    const [sx, sy] = grid(from);
    const enqueue = (x: number, y: number, previous: number, origin: Point): void => {
      if (x < 0 || x >= COLS || y < 0 || y >= ROWS) return;
      const key = KEY(x, y);
      if (parent[key] !== -2 || !movementSegmentClear(origin, center(x, y), obstacles)) return;
      parent[key] = previous;
      queue.push(key);
    };
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) enqueue(sx + dx, sy + dy, -1, from);
    }
    for (let cursor = 0; cursor < queue.length; cursor++) {
      const key = queue[cursor]!;
      const x = key % COLS, y = Math.floor(key / COLS);
      const here = center(x, y);
      const goal = finish(here);
      if (goal) {
        const points: Point[] = [];
        for (let node = key; node >= 0; node = parent[node]!) {
          points.push(center(node % COLS, Math.floor(node / COLS)));
        }
        points.reverse();
        if (goal !== here) points.push({ ...goal });
        return points;
      }
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1],
        [-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        enqueue(x + dx!, y + dy!, key, here);
      }
    }
    return [];
  }

  /** A basic attack must finish in both range AND line of sight. */
  function findAttackApproachPath(
    from: Point, target: Point, range: number, obstacles: readonly Obstacle[]
  ): Point[] {
    return findPickupPath(from, target, range, obstacles, true);
  }

  /** Check the actual actor-radius approach segment, not merely projectile sight. */
  function canApproachAttackDirectly(
    from: Point, target: Point, range: number, obstacles: readonly Obstacle[]
  ): boolean {
    const distance = Math.hypot(target.x - from.x, target.y - from.y);
    if (!hasLineOfSight(from, target, obstacles)) return false;
    if (distance <= range) return true;
    const fraction = (distance - Math.max(0, range - 4)) / distance;
    const goal = { x: from.x + (target.x - from.x) * fraction,
      y: from.y + (target.y - from.y) * fraction };
    return lineClear(from, goal, ACTOR_RADIUS, obstacles)
      && hasLineOfSight(goal, target, obstacles);
  }

  /** Resolve one click to a reachable destination without altering the existing pathfinder. */
  function resolveReachableDestination(
    from: Point,
    requested: Point,
    radius = ACTOR_RADIUS,
    obstacles: readonly Obstacle[] = defaultObstacles
  ): Point | null {
    if (!from || !requested || !Number.isFinite(from.x) || !Number.isFinite(from.y)
        || !Number.isFinite(requested.x) || !Number.isFinite(requested.y)
        || !Number.isFinite(radius) || radius <= 0 || !Array.isArray(obstacles)
        || obstacles.some(wall => !wall || !Number.isFinite(wall.x) || !Number.isFinite(wall.y)
          || !Number.isFinite(wall.width) || !Number.isFinite(wall.height)
          || wall.width <= 0 || wall.height <= 0)
        || !canOccupy(from, radius, obstacles)) return null;

    // Keep an already reachable destination exact rather than snapping it to the grid.
    if (canOccupy(requested, radius, obstacles) && findMovementPath(from, requested, radius, obstacles).length > 0) {
      return { ...requested };
    }

    // Compare squared Euclidean distances by their difference, scaled to stay
    // finite even for coordinates close to Number.MAX_VALUE. Clamping the target
    // would change which reachable location is mathematically nearest.
    const metricScale = Math.max(1, Math.abs(requested.x), Math.abs(requested.y));
    let best: Point = { ...from };
    let bestTravel = 0;
    const consider = (candidate: Point): void => {
      const distanceDelta = (candidate.x - best.x)
        * (((candidate.x + best.x) / 2 - requested.x) / metricScale)
        + (candidate.y - best.y)
        * (((candidate.y + best.y) / 2 - requested.y) / metricScale);
      const travel = Math.hypot(candidate.x - from.x, candidate.y - from.y);
      if (distanceDelta < 0
        || (distanceDelta === 0 && (travel < bestTravel
          || (travel === bestTravel && (candidate.x < best.x
            || (candidate.x === best.x && candidate.y < best.y)))))) {
        best = candidate;
        bestTravel = travel;
      }
    };

    const limit = COLS * ROWS;
    const state = new Uint8Array(limit); // 0 unknown, 1 passable, 2 blocked
    const visited = new Uint8Array(limit);
    const queue = new Int32Array(limit);
    let head = 0;
    let tail = 0;
    const walkable = (x: number, y: number): boolean => {
      const key = KEY(x, y);
      if (state[key] === 0) {
        state[key] = canOccupy(center(x, y), radius, obstacles) ? 1 : 2;
      }
      return state[key] === 1;
    };
    const enqueue = (x: number, y: number): void => {
      const key = KEY(x, y);
      if (visited[key]) return;
      visited[key] = 1;
      queue[tail++] = key;
    };

    // A valid position may lie in a cell whose *center* is blocked.
    // Seed only neighboring centers with an unobstructed segment from the actor.
    const [startX, startY] = grid(from);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const x = startX + dx, y = startY + dy;
        if (x < 0 || x >= COLS || y < 0 || y >= ROWS || !walkable(x, y)) continue;
        if (movementSegmentClear(from, center(x, y), obstacles,radius)) enqueue(x, y);
      }
    }

    const directions: ReadonlyArray<readonly [number, number]> = [
      [-1, 0], [1, 0], [0, -1], [0, 1],
      [-1, -1], [1, -1], [-1, 1], [1, 1]
    ];
    // Each cell is queued once: at most COLS*ROWS expansions, no repeated A*.
    while (head < tail && head < limit) {
      const key = queue[head++]!;
      const x = key % COLS, y = Math.floor(key / COLS);
      const here = center(x, y);
      consider(here);
      for (const [dx, dy] of directions) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || nx >= COLS || ny < 0 || ny >= ROWS) continue;
        const next = KEY(nx, ny);
        if (visited[next] || !walkable(nx, ny)) continue;
        if (dx !== 0 && dy !== 0 && (!walkable(x + dx, y) || !walkable(x, y + dy))) continue;
        if (!movementSegmentClear(here, center(nx, ny), obstacles,radius)) continue;
        enqueue(nx, ny);
      }
    }

    return canOccupy(best, radius, obstacles) && findMovementPath(from, best, radius, obstacles).length > 0
      ? { ...best }
      : null;
  }
  return Object.freeze({ bounds, canOccupy, moveActor, hasLineOfSight, findPath, movementSegmentClear, findMovementPath, findPickupPath, findAttackApproachPath, canApproachAttackDirectly, resolveReachableDestination });
}

/** Compatibility exports: all current world and dungeon callers retain
 * exactly the former dimensions and default obstacle set until migration. */
const legacyNavigation = createZoneNavigation({ width: WORLD_WIDTH, height: WORLD_HEIGHT }, OBSTACLES);
export const { canOccupy, moveActor, hasLineOfSight, findPath, movementSegmentClear, findMovementPath, findPickupPath, findAttackApproachPath, canApproachAttackDirectly, resolveReachableDestination } = legacyNavigation;
