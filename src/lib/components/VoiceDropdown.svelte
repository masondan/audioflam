<script lang="ts">
  import type { VoiceOption, CustomVoice } from '$lib/stores';
  import { customVoices } from '$lib/stores';

  interface Props {
    label: string;
    voices: VoiceOption[];
    value: VoiceOption | null;
    onchange: (voice: VoiceOption) => void;
    onopen?: () => void;
  }

  let { label, voices, value, onchange, onopen }: Props = $props();

  function getFlagForVoice(voice: VoiceOption): string {
    if (voice.provider === 'qwen' && voice.description.includes('Custom')) {
      return '★';
    }
    if (voice.provider === 'azure') {
      if (voice.name.startsWith('en-NG')) return '🇳🇬';
      if (voice.name.startsWith('en-GB')) return '🇬🇧';
    }
    if (voice.provider === 'yarngpt') return '🇳🇬';
    if (voice.provider === 'minimax') {
      if (voice.description.includes('Malawi')) return '🇲🇼';
      if (voice.description.includes('Zimbabwe')) return '🇿🇼';
    }
    if (voice.provider === 'qwen') {
      if (voice.description.includes('Malawi')) return '🇲🇼';
      if (voice.description.includes('Zimbabwe')) return '🇿🇼';
      if (voice.description.includes('Wales')) return '🏴󠁧󠁢󠁷󠁬󠁳󠁿';
      if (voice.description.includes('Nigerian')) return '🇳🇬';
    }
    return '';
  }

  function isCustomVoice(voice: VoiceOption): boolean {
    return voice.provider === 'qwen' && voice.description.includes('Custom');
  }
  
  let isOpen = $state(false);
  let playingVoice = $state<string | null>(null);
  let dropdownRef: HTMLDivElement;
  let audioElement: HTMLAudioElement | null = null;

  function getPreviewFilename(voice: VoiceOption): string {
    const baseName = voice.displayName.split(' ')[0].split('(')[0].toLowerCase();
    return `/voices/${baseName}.mp3`;
  }

  function toggle() {
    isOpen = !isOpen;
    if (isOpen && onopen) {
      onopen();
    }
  }

  function select(voice: VoiceOption) {
    onchange(voice);
    isOpen = false;
  }

  function previewVoice(event: MouseEvent, voice: VoiceOption) {
    event.stopPropagation();
    
    if (playingVoice === voice.name) {
      stopPreview();
      return;
    }

    stopPreview();
    playingVoice = voice.name;

    // Custom voice: decode base64 MP3 and play directly
    if (isCustomVoice(voice)) {
      const customVoice = $customVoices.find((v: CustomVoice) => v.id === voice.name);
      if (customVoice?.previewAudio) {
        try {
          // Strip data URI prefix if present
          let base64 = customVoice.previewAudio;
          if (base64.startsWith('data:')) {
            base64 = base64.split(',')[1];
          }

          const bytes = atob(base64);
          const arr = new Uint8Array(bytes.length);
          for (let i = 0; i < bytes.length; i++) arr[i] = bytes.charCodeAt(i);
          const blob = new Blob([arr], { type: 'audio/mp3' });
          audioElement = new Audio(URL.createObjectURL(blob));
          audioElement.onended = () => { playingVoice = null; };
          audioElement.onerror = () => { console.error('Custom voice preview error'); playingVoice = null; };
          audioElement.play();
        } catch (err) {
          console.error('Custom voice preview decode error:', err);
          playingVoice = null;
        }
      } else {
        playingVoice = null;
      }
      return;
    }

    // Built-in voice: load from static /voices/ files
    const previewUrl = getPreviewFilename(voice);
    audioElement = new Audio(previewUrl);
    
    audioElement.onended = () => {
      playingVoice = null;
    };
    
    audioElement.onerror = () => {
      console.error('Preview error: Failed to load', previewUrl);
      playingVoice = null;
    };
    
    audioElement.play();
  }

  function stopPreview() {
    if (audioElement) {
      audioElement.pause();
      audioElement = null;
    }
    playingVoice = null;
  }

  function handleClickOutside(event: MouseEvent) {
    if (dropdownRef && !dropdownRef.contains(event.target as Node)) {
      isOpen = false;
    }
  }

  $effect(() => {
    if (isOpen) {
      document.addEventListener('click', handleClickOutside);
    }
    return () => {
      document.removeEventListener('click', handleClickOutside);
    };
  });
</script>

<div class="dropdown" bind:this={dropdownRef}>
  {#if label}
    <span class="dropdown-label" id="voice-dropdown-label">{label}</span>
  {/if}
  <button 
    type="button" 
    class="dropdown-trigger" 
    class:open={isOpen}
    onclick={toggle}
    aria-expanded={isOpen}
    aria-haspopup="listbox"
  >
    <span class="dropdown-value" class:placeholder={!value}>{value ? `${getFlagForVoice(value)} ${value.displayName}` : 'Select voice'}</span>
    <img 
      src={isOpen ? '/icons/icon-collapse.svg' : '/icons/icon-expand.svg'} 
      alt="" 
      class="dropdown-icon"
    />
  </button>
  
  {#if isOpen}
    <ul class="dropdown-menu" role="listbox">
      {#each voices as voice, i}
        <li>
          <div class="dropdown-option-row">
            <button
              type="button"
              class="dropdown-option"
              class:selected={voice.name === value?.name}
              onclick={() => select(voice)}
              role="option"
              aria-selected={voice.name === value?.name}
            >
              <span class="voice-name"><span class="flag" class:star={isCustomVoice(voice)}>{getFlagForVoice(voice)}</span>{voice.displayName}</span>
              {#if voice.provider === 'azure'}
                <span class="speed-badge">⚡</span>
              {/if}
            </button>
            <button
              type="button"
              class="preview-btn"
              class:playing={playingVoice === voice.name}
              onclick={(e) => previewVoice(e, voice)}
              aria-label={`Preview ${voice.displayName}`}
            >
              <img 
                src={playingVoice === voice.name ? '/icons/icon-speak-fill.svg' : '/icons/icon-speak.svg'} 
                alt=""
                class="preview-icon"
              />
            </button>
          </div>
        </li>
        {#if i < voices.length - 1}
          <li class="dropdown-separator" role="separator"></li>
        {/if}
      {/each}
    </ul>
  {/if}
</div>

<style>
  .dropdown {
    position: relative;
    width: 100%;
  }

  .dropdown-label {
    display: block;
    font-size: var(--font-size-base);
    color: var(--text-primary);
    font-weight: var(--font-weight-medium);
    margin-bottom: var(--spacing-xs);
  }

  .dropdown-trigger {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px var(--spacing-md);
    background: var(--bg-white);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
    font-size: var(--font-size-base);
    font-weight: var(--font-weight-regular);
    line-height: var(--line-height-normal);
    color: var(--text-primary);
    cursor: pointer;
    transition: border-color var(--transition-fast);
  }

  .dropdown-trigger:hover {
    border-color: var(--color-border);
  }

  .dropdown-trigger.open {
    border-color: var(--color-border-active);
    border-bottom-left-radius: 0;
    border-bottom-right-radius: 0;
  }

  .dropdown-value {
    text-align: left;
  }

  .dropdown-value.placeholder {
    color: #1f1f1f;
    font-weight: 500;
  }

  .dropdown-icon {
    width: 20px;
    height: 20px;
    flex-shrink: 0;
    filter: invert(0.33);
  }

  .dropdown-menu {
    position: relative;
    width: 100%;
    background: var(--bg-white);
    border: 1px solid var(--color-border-active);
    border-top: none;
    border-bottom-left-radius: var(--radius-md);
    border-bottom-right-radius: var(--radius-md);
    list-style: none;
    margin: 0;
    padding: 0;
    z-index: 100;
    animation: slideDown var(--transition-fast);
  }

  @keyframes slideDown {
    from {
      opacity: 0;
      transform: translateY(-4px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }

  .dropdown-option-row {
    display: flex;
    align-items: center;
    width: 100%;
  }

  .dropdown-option {
    flex: 1;
    display: flex;
    align-items: center;
    padding: 12px var(--spacing-md);
    background: none;
    border: none;
    font-size: var(--font-size-base);
    font-weight: var(--font-weight-regular);
    color: var(--text-primary);
    cursor: pointer;
    text-align: left;
    transition: background-color var(--transition-fast);
  }

  .dropdown-option:hover {
    background-color: var(--color-highlight);
  }

  .dropdown-option.selected {
    color: var(--color-primary);
    font-weight: var(--font-weight-semibold);
  }

  .preview-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 44px;
    height: 44px;
    background: none;
    border: none;
    cursor: pointer;
    transition: background-color var(--transition-fast);
  }

  .preview-icon {
    width: 24px;
    height: 24px;
    filter: invert(0.54) sepia(0.5) hue-rotate(248deg);
  }

  .preview-btn.playing .preview-icon {
    filter: invert(0.32) sepia(0.6) hue-rotate(248deg) saturate(1.5);
  }

  .dropdown-separator {
    height: 1px;
    background-color: var(--color-border);
    margin: 0 var(--spacing-md);
  }

  .voice-name {
    flex: 1;
    display: flex;
    align-items: center;
    gap: var(--spacing-xs);
  }

  .flag {
    display: inline-block;
    width: 20px;
    text-align: center;
  }

  .flag.star {
    color: var(--color-primary);
  }

  .speed-badge {
    font-size: 12px;
    margin-left: 4px;
  }

</style>
