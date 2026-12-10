import { Routes } from '@angular/router';

export const routes: Routes = [
  {
    path: '',
    loadComponent: () => import('./features/explore/explore-page').then((m) => m.ExplorePage),
    title: 'MicroQuest · Explorar',
  },
  {
    path: 'mis-lugares',
    loadComponent: () => import('./features/my-places/my-places-page').then((m) => m.MyPlacesPage),
    title: 'MicroQuest · Mis lugares',
  },
  {
    path: 'recomendar',
    loadComponent: () => import('./features/recommend/recommend-page').then((m) => m.RecommendPage),
    title: 'MicroQuest · Recomendar lugar',
  },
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
