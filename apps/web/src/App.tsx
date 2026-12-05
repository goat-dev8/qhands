import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { Sk } from './components/ui';
import Home from './pages/Home';
import Try from './pages/Try';
import Attack from './pages/Attack';
import Worker from './pages/Worker';

const WorkerTask = lazy(() => import('./pages/WorkerTask'));
const WorkerMe = lazy(() => import('./pages/WorkerMe'));
const Agent = lazy(() => import('./pages/Agent'));
const Phone = lazy(() => import('./pages/Phone'));
const OwnerProof = lazy(() => import('./pages/OwnerProof'));
const BusinessProof = lazy(() => import('./pages/BusinessProof'));
const Consent = lazy(() => import('./pages/Consent'));
const Proof = lazy(() => import('./pages/Proof'));
const Judges = lazy(() => import('./pages/Judges'));
const Roadmap = lazy(() => import('./pages/Roadmap'));

export default function App() {
  return (
    <Suspense fallback={<div className="space-y-3 py-6"><Sk className="h-10 w-2/3" /><Sk className="h-40 w-full" /></div>}>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Home />} />
          <Route path="try" element={<Try />} />
          <Route path="attack" element={<Attack />} />
          <Route path="w" element={<Worker />} />
          <Route path="w/task/:id" element={<WorkerTask />} />
          <Route path="w/me" element={<WorkerMe />} />
          <Route path="agents/:token" element={<Agent />} />
          <Route path="p/:sid" element={<Phone />} />
          <Route path="agents/:token/owner" element={<OwnerProof />} />
          <Route path="agents/:token/business" element={<BusinessProof />} />
          <Route path="consent" element={<Consent />} />
          <Route path="proof/:taskId" element={<Proof />} />
          <Route path="judges" element={<Judges />} />
          <Route path="roadmap" element={<Roadmap />} />
          <Route path="quantum" element={<Navigate to="/roadmap" replace />} />
          <Route path="*" element={<div className="py-10"><h1 className="headline text-[44px] sm:text-[64px]">Not found</h1><p className="text-muted">This route does not exist.</p></div>} />
        </Route>
      </Routes>
    </Suspense>
  );
}
