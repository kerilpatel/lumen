import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Logo } from "@/components/Logo";

export default function NotFound() {
  return (
    <div className="min-h-screen w-full flex items-center justify-center bg-background text-foreground px-6">
      <div className="max-w-md text-center space-y-4">
        <div className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary mx-auto">
          <Logo size={22} />
        </div>
        <h1 className="text-2xl font-semibold tracking-tight" style={{ fontFamily: "var(--font-serif)" }}>
          We couldn't find that page
        </h1>
        <p className="text-sm text-muted-foreground leading-relaxed">
          The route you opened isn't part of Lumen.
        </p>
        <Link href="/">
          <Button data-testid="button-back-home">Back to editor</Button>
        </Link>
      </div>
    </div>
  );
}
