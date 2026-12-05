import { createRoot } from "react-dom/client"
import { DriverFuelTicket } from "@/components/vehicules/v3/DriverFuelTicket"
createRoot(document.getElementById("root")!).render(<main style={{ maxWidth: 420, margin: "0 auto", padding: 16 }}><h1 className="text-2xl font-bold">Ticket carburant</h1><DriverFuelTicket /></main>)
