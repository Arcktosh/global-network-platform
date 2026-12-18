import { sections } from '../../sections';
import Portal from '../portal';

export const dynamicParams = false;
export function generateStaticParams() {
  return sections.map((section) => ({ section }));
}
export default async function Section({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  return <Portal key={section} section={section} />;
}
