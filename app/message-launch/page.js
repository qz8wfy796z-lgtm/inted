import MessageLaunchScreen from "@/components/message-launch-screen";

export const dynamic = "force-dynamic";

export default async function MessageLaunchPage({ searchParams }) {
  const params = await searchParams;
  return <MessageLaunchScreen target={params?.target || ""} message={params?.message || ""} />;
}
