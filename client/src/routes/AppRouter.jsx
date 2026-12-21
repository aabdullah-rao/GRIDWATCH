import FieldCrews from '../pages/FieldCrews.jsx';
import Assets from '../pages/Assets.jsx';
import Outages from '../pages/Outages.jsx';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import AppLayout from '../layouts/AppLayout.jsx';
import Dashboard from '../pages/Dashboard.jsx';
import ServiceAreas from '../pages/ServiceAreas.jsx';
import Login from '../pages/Login.jsx';
import NotFound from '../pages/NotFound.jsx';

export default function AppRouter() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<AppLayout />}>
          <Route index element={<Navigate to="/dashboard" replace />} />
          <Route path="dashboard" element={<Dashboard />} />
          <Route path="field-crews" element={<FieldCrews />} />
          <Route path="assets" element={<Assets />} />
          <Route path="outages" element={<Outages />} />
          <Route path="service-areas" element={<ServiceAreas />} />
        </Route>
        <Route path="/login" element={<Login />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </BrowserRouter>
  );
}
