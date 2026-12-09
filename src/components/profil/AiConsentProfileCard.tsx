import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { AiConsentControls, AiConsentInfo } from "@/components/ai/AiConsentCard"

export function AiConsentProfileCard({ consented, companyAiEnabled }: { consented: boolean; companyAiEnabled: boolean }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Intelligence artificielle</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <AiConsentInfo />
        {!companyAiEnabled && (
          <p className="text-sm text-amber-700 dark:text-amber-300">Votre société a coupé les fonctions d&apos;intelligence artificielle : elles restent inaccessibles, même avec votre accord.</p>
        )}
        <AiConsentControls consented={consented} />
      </CardContent>
    </Card>
  )
}
