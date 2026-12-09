import { Redirect } from 'expo-router';

/** Legacy route: connectors now live in the combined 系统与诊断 screen. */
export default function ConnectorsRedirect() {
  return <Redirect href="/settings/infra" />;
}
