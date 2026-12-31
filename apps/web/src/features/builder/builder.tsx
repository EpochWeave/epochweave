import { ActionGroup, Tabs, TabsContent, TabsList, TabsTrigger } from '@ew/ui/components';
import { NavLink, useNavigate, useParams } from 'react-router';
import { useWorkspace } from '../../shared/workspace/workspace';
import { PageHeader } from '../../shared/ui/page';
import { InterfaceGallery } from '../interfaces';
import type { ReactElement } from 'react';
import { Objects } from './objects';
import { MetadataHistory } from './metadata-history';
import { ObjectBuilder } from './object-builder';

export function Builder(): ReactElement {
  const { id, meta } = useWorkspace();
  const { object, tab = 'objects' } = useParams();
  const navigate = useNavigate();
  // An object that was just made is known a moment after its page opens: the form starts again with its names.
  if (object !== undefined) return <ObjectBuilder key={meta.object(object)?.id ?? `${object}?`} objectKey={object} />;
  return (
    <>
      <PageHeader
        title="Builder"
        description="The objects, fields and status flows of this workspace. Each change is checked first and becomes a version you can roll back."
        actions={<ActionGroup label="Actions" main={{ label: 'Build with AI', link: <NavLink to={`/w/${id}/compose`} /> }} />}
      />
      <Tabs value={tab} onValueChange={(t) => void navigate(`/w/${id}/builder${t === 'objects' ? '' : `/~/${t}`}`)} className="px-6">
        <TabsList variant="line" aria-label="Builder">
          <TabsTrigger value="objects">Objects</TabsTrigger>
          <TabsTrigger value="interfaces">Interfaces</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
        </TabsList>
        <TabsContent value="objects" className="py-6">
          <Objects />
        </TabsContent>
        <TabsContent value="interfaces" className="py-6">
          <InterfaceGallery />
        </TabsContent>
        <TabsContent value="history" className="py-6">
          <MetadataHistory />
        </TabsContent>
      </Tabs>
      <p className="px-6 pb-6 text-sm text-ink-muted">
        Version {meta.version}
        {meta.resolved.modules.length > 0 ? ` · Modules: ${meta.resolved.modules.map((m) => `${m.key} ${m.version}`).join(', ')}` : ''}
      </p>
    </>
  );
}
