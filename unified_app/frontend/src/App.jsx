import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { RunProvider } from './context/RunContext.jsx';
import Navbar from './components/Navbar.jsx';
import DashboardPage from './pages/DashboardPage.jsx';
import WeedDetectionPage from './pages/WeedDetectionPage.jsx';
import SprayPlannerPage from './pages/SprayPlannerPage.jsx';
import SimulatorPage from './pages/SimulatorPage.jsx';

export default function App() {
  return (
    <BrowserRouter>
      <RunProvider>
        <Navbar />
        <Routes>
          <Route path="/" element={<DashboardPage />} />
          <Route path="/weed-detection" element={<WeedDetectionPage />} />
          <Route path="/spray-planner" element={<SprayPlannerPage />} />
          <Route path="/simulator" element={<SimulatorPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </RunProvider>
    </BrowserRouter>
  );
}
