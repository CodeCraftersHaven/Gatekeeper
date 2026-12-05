import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Trash2, Eye, EyeOff, ChevronUp, ChevronDown } from 'lucide-react';
import { createContainer, getContainers, updateContainer, ContainerContent } from '../lib/api';

type ComponentType = 'text' | 'section' | 'separator' | 'gallery';

interface TextComponent {
  type: 'text';
  id: string;
  content: string;
}

interface SectionComponent {
  type: 'section';
  id: string;
  title: string;
  description: string;
  thumbnail?: string;
}

interface SeparatorComponent {
  type: 'separator';
  id: string;
}

interface GalleryComponent {
  type: 'gallery';
  id: string;
  images: string[];
}

type Component = TextComponent | SectionComponent | SeparatorComponent | GalleryComponent;

interface FormState {
  title: string;
  description: string;
  color?: string;
  components: any[];
}

export default function ContainerCreator() {
  const { guildId: rawGuildId, id } = useParams<{ guildId?: string; id?: string }>();
  const guildId = rawGuildId!;
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showPreview, setShowPreview] = useState(true);
  
  const [form, setForm] = useState<FormState>({
    title: '',
    description: '',
    color: '#000000',
    components: [],
  });

  if (!guildId) {
    return <div className="text-red-500 p-4">Guild ID required</div>;
  }

  useEffect(() => {
    if (id) {
      loadContainer();
    }
  }, [id]);

  async function loadContainer() {
    try {
      setLoading(true);
      const containers = await getContainers(guildId);
      const container = containers.find(c => c.id === id);
      if (container) {
        const content = typeof container.content === 'string' 
          ? JSON.parse(container.content) 
          : container.content;
        
        setForm({
          title: content.title || '',
          description: content.description || '',
          color: content.color || '#000000',
          components: content.components || [],
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load container');
    } finally {
      setLoading(false);
    }
  }

  async function handleSave() {
    try {
      setLoading(true);
      setError(null);

      const container: ContainerContent = {
        title: form.title,
        description: form.description,
        color: form.color,
        components: form.components,
      };

      if (id) {
        await updateContainer(guildId, id, { content: container });
      } else {
        await createContainer(guildId, { name: form.title, content: container });
      }

      navigate(`/guilds/${guildId}/containers`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save container');
    } finally {
      setLoading(false);
    }
  }

  function addComponent(type: ComponentType) {
    const newId = `${type}-${Date.now()}`;
    let component: Component;

    if (type === 'text') {
      component = { type: 'text', id: newId, content: '' } as TextComponent;
    } else if (type === 'section') {
      component = { type: 'section', id: newId, title: '', description: '' } as SectionComponent;
    } else if (type === 'separator') {
      component = { type: 'separator', id: newId } as SeparatorComponent;
    } else {
      component = { type: 'gallery', id: newId, images: [] } as GalleryComponent;
    }

    setForm(prev => ({
      ...prev,
      components: [...prev.components, component],
    }));
  }

  function updateComponent(id: string, updates: Partial<Component>) {
    setForm(prev => ({
      ...prev,
      components: prev.components.map(c => 
        c.id === id ? { ...c, ...updates } : c
      ),
    }));
  }

  function removeComponent(id: string) {
    setForm(prev => ({
      ...prev,
      components: prev.components.filter(c => c.id !== id),
    }));
  }

  function moveComponent(index: number, direction: 'up' | 'down') {
    const newIndex = direction === 'up' ? index - 1 : index + 1;
    if (newIndex < 0 || newIndex >= form.components.length) return;

    const components = [...form.components];
    [components[index], components[newIndex]] = [components[newIndex], components[index]];
    setForm(prev => ({ ...prev, components }));
  }

  function addGalleryImage(componentId: string) {
    setForm(prev => ({
      ...prev,
      components: prev.components.map(c => {
        if (c.id === componentId && c.type === 'gallery') {
          return { ...c, images: [...c.images, ''] };
        }
        return c;
      }),
    }));
  }

  function updateGalleryImage(componentId: string, imageIndex: number, url: string) {
    setForm(prev => ({
      ...prev,
      components: prev.components.map(c => {
        if (c.id === componentId && c.type === 'gallery') {
          const images = [...c.images];
          images[imageIndex] = url;
          return { ...c, images };
        }
        return c;
      }),
    }));
  }

  function removeGalleryImage(componentId: string, imageIndex: number) {
    setForm(prev => ({
      ...prev,
      components: prev.components.map((c: any) => {
        if (c.id === componentId && c.type === 'gallery') {
          return { ...c, images: c.images.filter((_: any, i: number) => i !== imageIndex) };
        }
        return c;
      }),
    }));
  }

  return (
    <div className="min-h-screen bg-gray-900 text-white p-6">
      <div className="max-w-7xl mx-auto">
        <div className="flex items-center justify-between mb-6">
          <h1 className="text-3xl font-bold">Container Creator</h1>
          <button
            onClick={() => setShowPreview(!showPreview)}
            className="flex items-center gap-2 px-4 py-2 bg-blue-600 rounded-lg hover:bg-blue-700"
          >
            {showPreview ? <EyeOff size={20} /> : <Eye size={20} />}
            {showPreview ? 'Hide' : 'Show'} Preview
          </button>
        </div>

        {error && (
          <div className="mb-4 p-4 bg-red-900 border border-red-700 rounded-lg">
            {error}
          </div>
        )}

        <div className={`grid gap-6 ${showPreview ? 'grid-cols-2' : 'grid-cols-1'}`}>
          {/* Editor Panel */}
          <div className="space-y-6">
            {/* Basic Info */}
            <div className="bg-gray-800 rounded-lg p-6">
              <h2 className="text-xl font-bold mb-4">Container Info</h2>
              
              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-medium mb-2">Title</label>
                  <input
                    type="text"
                    maxLength={256}
                    value={form.title}
                    onChange={(e) => setForm(prev => ({ ...prev, title: e.target.value }))}
                    className="w-full px-4 py-2 bg-gray-700 border border-gray-600 rounded-lg focus:outline-none focus:border-blue-500"
                    placeholder="Container title"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium mb-2">Description</label>
                  <textarea
                    maxLength={2048}
                    value={form.description}
                    onChange={(e) => setForm(prev => ({ ...prev, description: e.target.value }))}
                    className="w-full px-4 py-2 bg-gray-700 border border-gray-600 rounded-lg focus:outline-none focus:border-blue-500 resize-none"
                    rows={3}
                    placeholder="Container description"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium mb-2">Accent Color</label>
                  <div className="flex gap-2">
                    <input
                      type="color"
                      value={form.color}
                      onChange={(e) => setForm(prev => ({ ...prev, color: e.target.value }))}
                      className="w-12 h-10 border border-gray-600 rounded cursor-pointer"
                    />
                    <input
                      type="text"
                      value={form.color}
                      onChange={(e) => setForm(prev => ({ ...prev, color: e.target.value }))}
                      className="flex-1 px-3 py-2 bg-gray-700 border border-gray-600 rounded-lg focus:outline-none focus:border-blue-500 font-mono text-sm"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Components */}
            <div className="bg-gray-800 rounded-lg p-6">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-xl font-bold">Components ({form.components.length})</h2>
              </div>

              {/* Add Component Buttons */}
              <div className="grid grid-cols-2 gap-2 mb-6">
                <button
                  onClick={() => addComponent('text')}
                  className="px-3 py-2 bg-blue-600 rounded hover:bg-blue-700 text-sm font-medium"
                >
                  + Text
                </button>
                <button
                  onClick={() => addComponent('section')}
                  className="px-3 py-2 bg-blue-600 rounded hover:bg-blue-700 text-sm font-medium"
                >
                  + Section
                </button>
                <button
                  onClick={() => addComponent('separator')}
                  className="px-3 py-2 bg-blue-600 rounded hover:bg-blue-700 text-sm font-medium"
                >
                  + Separator
                </button>
                <button
                  onClick={() => addComponent('gallery')}
                  className="px-3 py-2 bg-blue-600 rounded hover:bg-blue-700 text-sm font-medium"
                >
                  + Gallery
                </button>
              </div>

              {/* Components List */}
              <div className="space-y-3 max-h-96 overflow-y-auto">
                {form.components.map((comp, idx) => (
                  <div key={comp.id} className="bg-gray-700 rounded-lg p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold text-blue-400">
                        {comp.type.charAt(0).toUpperCase() + comp.type.slice(1)}
                      </span>
                      <div className="flex gap-1">
                        <button
                          onClick={() => moveComponent(idx, 'up')}
                          disabled={idx === 0}
                          className="p-1 text-gray-400 hover:text-white disabled:opacity-50"
                        >
                          <ChevronUp size={16} />
                        </button>
                        <button
                          onClick={() => moveComponent(idx, 'down')}
                          disabled={idx === form.components.length - 1}
                          className="p-1 text-gray-400 hover:text-white disabled:opacity-50"
                        >
                          <ChevronDown size={16} />
                        </button>
                        <button
                          onClick={() => removeComponent(comp.id)}
                          className="p-1 text-red-400 hover:bg-red-900 rounded"
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </div>

                    {/* Component-specific UI */}
                    {comp.type === 'text' && (
                      <textarea
                        value={comp.content}
                        onChange={(e) => updateComponent(comp.id, { content: e.target.value })}
                        maxLength={2000}
                        className="w-full px-3 py-2 bg-gray-600 border border-gray-500 rounded focus:outline-none focus:border-blue-500 text-sm resize-none"
                        rows={3}
                        placeholder="Text content..."
                      />
                    )}

                    {comp.type === 'section' && (
                      <div className="space-y-2">
                        <input
                          type="text"
                          value={comp.title}
                          onChange={(e) => updateComponent(comp.id, { title: e.target.value })}
                          maxLength={256}
                          className="w-full px-3 py-2 bg-gray-600 border border-gray-500 rounded focus:outline-none focus:border-blue-500 text-sm"
                          placeholder="Section title"
                        />
                        <textarea
                          value={comp.description}
                          onChange={(e) => updateComponent(comp.id, { description: e.target.value })}
                          maxLength={2000}
                          className="w-full px-3 py-2 bg-gray-600 border border-gray-500 rounded focus:outline-none focus:border-blue-500 text-sm resize-none"
                          rows={2}
                          placeholder="Section description"
                        />
                        <input
                          type="url"
                          value={comp.thumbnail || ''}
                          onChange={(e) => updateComponent(comp.id, { thumbnail: e.target.value })}
                          className="w-full px-3 py-2 bg-gray-600 border border-gray-500 rounded focus:outline-none focus:border-blue-500 text-sm"
                          placeholder="Thumbnail URL (optional)"
                        />
                      </div>
                    )}

                    {comp.type === 'gallery' && (
                      <div className="space-y-2">
                        {comp.images.map((url: string, imgIdx: number) => (
                          <div key={imgIdx} className="flex gap-2">
                            <input
                              type="url"
                              value={url}
                              onChange={(e) => updateGalleryImage(comp.id, imgIdx, e.target.value)}
                              className="flex-1 px-3 py-2 bg-gray-600 border border-gray-500 rounded focus:outline-none focus:border-blue-500 text-sm"
                              placeholder="https://..."
                            />
                            <button
                              onClick={() => removeGalleryImage(comp.id, imgIdx)}
                              className="p-2 text-red-400 hover:bg-red-900 rounded"
                            >
                              <Trash2 size={16} />
                            </button>
                          </div>
                        ))}
                        <button
                          onClick={() => addGalleryImage(comp.id)}
                          className="w-full px-2 py-1 bg-gray-600 border border-gray-500 rounded hover:bg-gray-500 text-sm"
                        >
                          + Add Image
                        </button>
                      </div>
                    )}
                  </div>
                ))}
                {form.components.length === 0 && (
                  <p className="text-gray-400 text-sm italic py-4 text-center">
                    No components yet. Click a button above to add one.
                  </p>
                )}
              </div>
            </div>

            {/* Action Buttons */}
            <div className="flex gap-4">
              <button
                onClick={handleSave}
                disabled={loading || !form.title}
                className="flex-1 px-6 py-3 bg-blue-600 rounded-lg font-bold hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {loading ? 'Saving...' : id ? 'Update Container' : 'Create Container'}
              </button>
              <button
                onClick={() => navigate(`/guilds/${guildId}/containers`)}
                className="flex-1 px-6 py-3 bg-gray-700 rounded-lg font-bold hover:bg-gray-600"
              >
                Cancel
              </button>
            </div>
          </div>

          {/* Preview Panel */}
          {showPreview && (
            <div className="bg-gray-800 rounded-lg p-6 h-fit sticky top-6">
              <h2 className="text-xl font-bold mb-4">Live Preview</h2>
              <ContainerPreview form={form} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ContainerPreview({ form }: { form: FormState }) {
  return (
    <div className="space-y-4">
      {/* Container Card */}
      <div
        className="rounded-lg overflow-hidden border-2 border-gray-600"
        style={{ borderLeftColor: form.color, borderLeftWidth: '4px' }}
      >
        <div className="bg-gray-700 p-4 space-y-3">
          {/* Title */}
          {form.title && (
            <h3 className="text-lg font-bold text-white">
              {form.title}
            </h3>
          )}

          {/* Description */}
          {form.description && (
            <p className="text-sm text-gray-300">
              {form.description}
            </p>
          )}

          {/* Components */}
          {form.components.length > 0 && (
            <div className="space-y-3 mt-4 pt-3 border-t border-gray-600">
              {form.components.map((comp) => (
                <div key={comp.id}>
                  {comp.type === 'text' && (
                    <div className="text-sm text-gray-200 whitespace-pre-wrap break-words">
                      {comp.content}
                    </div>
                  )}

                  {comp.type === 'section' && (
                    <div className="bg-gray-600 rounded p-3">
                      {comp.thumbnail && (
                        <img
                          src={comp.thumbnail}
                          alt="Thumbnail"
                          className="w-full h-24 object-cover rounded mb-2"
                          onError={(e) => {
                            (e.target as HTMLImageElement).style.display = 'none';
                          }}
                        />
                      )}
                      {comp.title && (
                        <h4 className="font-semibold text-white text-sm">{comp.title}</h4>
                      )}
                      {comp.description && (
                        <p className="text-xs text-gray-300 mt-1">{comp.description}</p>
                      )}
                    </div>
                  )}

                  {comp.type === 'separator' && (
                    <div className="h-px bg-gray-600 my-2" />
                  )}

                  {comp.type === 'gallery' && comp.images.length > 0 && (
                    <div>
                      <p className="text-xs text-gray-400 mb-2">
                        Gallery ({comp.images.length} images)
                      </p>
                      <div className="grid grid-cols-3 gap-2">
                        {comp.images.slice(0, 6).map((url: string, idx: number) => (
                          <div key={idx} className="rounded overflow-hidden bg-gray-600 aspect-square">
                            <img
                              src={url}
                              alt={`Gallery ${idx + 1}`}
                              className="w-full h-full object-cover"
                              onError={(e) => {
                                (e.target as HTMLImageElement).style.display = 'none';
                              }}
                            />
                          </div>
                        ))}
                      </div>
                      {comp.images.length > 6 && (
                        <p className="text-xs text-gray-400 mt-2">
                          +{comp.images.length - 6} more images
                        </p>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Stats */}
      <div className="bg-gray-700 rounded-lg p-3 text-xs space-y-1">
        <p><span className="text-gray-400">Components:</span> {form.components.length}</p>
        <p><span className="text-gray-400">Title:</span> {form.title.length}/256</p>
        <p><span className="text-gray-400">Description:</span> {form.description.length}/2048</p>
      </div>

      {/* Info */}
      <div className="bg-blue-900 border border-blue-700 rounded-lg p-3 text-xs text-blue-200">
        <p className="font-semibold mb-1">✓ Live Preview</p>
        <p>Changes appear instantly as you edit.</p>
      </div>
    </div>
  );
}
