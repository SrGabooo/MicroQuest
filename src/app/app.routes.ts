import { Routes } from '@angular/router';

export const routes: Routes = [
  { path: '', loadComponent: () => import('./features/map/map-page').then((m) => m.MapPage), title: 'MicroQuest · Mapa' },
  {
    path: 'misiones',
    loadComponent: () => import('./features/missions/missions-page').then((m) => m.MissionsPage),
    title: 'MicroQuest · Misiones',
  },
  {
    path: 'ranking',
    loadComponent: () => import('./features/ranking/ranking-page').then((m) => m.RankingPage),
    title: 'MicroQuest · Ranking',
  },
  { path: '**', redirectTo: '' },
];
