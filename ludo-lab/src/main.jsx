import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import LudoGame from './ludo/LudoGame'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <LudoGame />
  </StrictMode>
)
