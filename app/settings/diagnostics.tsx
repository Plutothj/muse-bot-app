import { Redirect } from 'expo-router';

/** Legacy route: diagnostics are the third tab of 系统与诊断. */
export default function DiagnosticsRedirect() {
  return (
    <Redirect href={{ pathname: '/settings/infra', params: { tab: 'diagnostics' } } as never} />
  );
}
