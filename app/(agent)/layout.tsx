import { AgentAuthProvider } from "./components/AuthContext";
import AgentShell from "./components/AgentShell";

export default function AgentLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <AgentAuthProvider>
      <AgentShell>{children}</AgentShell>
    </AgentAuthProvider>
  );
}
