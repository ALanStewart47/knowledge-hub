import { Routes, Route } from 'react-router'
import AuthLayout from './components/AuthLayout'
import Home from './pages/Home'
import InputPage from './pages/InputPage'
import SummariesPage from './pages/SummariesPage'
import KbPage from './pages/KbPage'
import SettingsPage from './pages/SettingsPage'
import Login from "./pages/Login"
import NotFound from "./pages/NotFound"

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route element={<AuthLayout />}>
        <Route path="/" element={<Home />} />
        <Route path="/input" element={<InputPage />} />
        <Route path="/summaries" element={<SummariesPage />} />
        <Route path="/kb" element={<KbPage />} />
        <Route path="/settings" element={<SettingsPage />} />
      </Route>
      <Route path="*" element={<NotFound />} />
    </Routes>
  )
}
