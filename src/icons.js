import {
  Footprints, Bike, Bus, TramFront, TrainFront, Car, Plane, Zap, Users, Motorbike, Scooter, House, Briefcase,
  GraduationCap, ShoppingBag, UtensilsCrossed, Ticket, Dumbbell, ClipboardList, ArrowDownUp, HeartPulse, MapPin,
  CalendarDays, Leaf, User, X, Check, Pencil, Route, Clock, Trash2, Cloud, RefreshCw, Magnet, Play, Pause, Sparkles,
  Flag, Lightbulb, Navigation, Pizza, Trophy, Star, LocateFixed, Volume2, Lock, Coffee, ChevronRight, ChevronLeft, Copy, Database, Palette, Shield, Waypoints, Move, Undo2, TramFront as Metro,
} from 'lucide';

const N = {
  walk: Footprints, bike: Bike, ebike: Zap, escooter: Scooter, bus: Bus, tram: TramFront, metro: Metro, train: TrainFront,
  car: Car, carpool: Users, ev: Zap, motorbike: Motorbike, plane: Plane, moto: Motorbike, scooter: Scooter,
  home: House, work: Briefcase, education: GraduationCap, shopping: ShoppingBag, eating: UtensilsCrossed, leisure: Ticket,
  sport: Dumbbell, visit: Users, errand: ClipboardList, dropoff: ArrowDownUp, health: HeartPulse, other: MapPin,
  diary: CalendarDays, leaf: Leaf, user: User, x: X, check: Check, pencil: Pencil, route: Route, clock: Clock, trash: Trash2,
  cloud: Cloud, sync: RefreshCw, magnet: Magnet, play: Play, pause: Pause, spark: Sparkles, flag: Flag, tip: Lightbulb,
  right: ChevronRight, left: ChevronLeft, copy: Copy, db: Database, palette: Palette, shield: Shield, waypoints: Waypoints,
  move: Move, undo: Undo2, pin: MapPin, go: Navigation, food: Pizza, trophy: Trophy, star: Star, locate: LocateFixed,
  volume: Volume2, lock: Lock, cafe: Coffee,
};

export const icon = name => {
  const node = N[name] || MapPin;
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${node.map(([t, a]) => `<${t} ${Object.entries(a).map(([k, v]) => `${k}="${v}"`).join(' ')}/>`).join('')}</svg>`;
};

// App mark: replace with the company logo (inline SVG).
export const logo = `<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M6 26C4 13 13 5 27 5c0 15-8 24-21 21Z" fill="var(--accent)"/><path d="M5 28 19 13" stroke="var(--surface)" stroke-width="2.4" stroke-linecap="round"/></svg>`;
