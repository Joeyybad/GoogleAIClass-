// App.tsx

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { indexedDbService } from './services/indexedDbService';
import { pokemonApiService } from './services/pokemonApiService';
import { Pokemon, TokenBalance, AppMessage, PokemonStatus, PokemonRarity } from './types';
import Button from './components/Button';
import Modal from './components/Modal';
import { Coins, Sparkles, RefreshCw, XCircle, Gem, Loader2, Trophy, Menu, ArrowRight } from 'lucide-react';

const GENERATION_COST = 10;

const getRarityResellValue = (rarity: PokemonRarity): number => {
  switch (rarity) {
    case PokemonRarity.S_PLUS: return 25;
    case PokemonRarity.S: return 15;
    case PokemonRarity.A: return 10;
    case PokemonRarity.B: return 5;
    case PokemonRarity.C: return 4;
    case PokemonRarity.D: return 3;
    case PokemonRarity.E: return 2;
    case PokemonRarity.F: return 1;
    default: return 1;
  }
};

const getRarityScore = (rarity: PokemonRarity, status: PokemonStatus): number => {
  const ownedPoints: { [key in PokemonRarity]: number } = {
    [PokemonRarity.S_PLUS]: 100,
    [PokemonRarity.S]: 75,
    [PokemonRarity.A]: 50,
    [PokemonRarity.B]: 25,
    [PokemonRarity.C]: 15,
    [PokemonRarity.D]: 10,
    [PokemonRarity.E]: 5,
    [PokemonRarity.F]: 2,
  };
  
  if (status === PokemonStatus.OWNED) {
    return ownedPoints[rarity] || 0;
  }
  
  // Resold pokemons give ~20% of their value, rounded down, minimum 1
  return Math.max(1, Math.floor((ownedPoints[rarity] || 0) * 0.2));
};

const getTrainerRank = (score: number): string => {
  if (score >= 1000) return 'Pokémon Master';
  if (score >= 500) return 'Expert Trainer';
  if (score >= 250) return 'Skilled Trainer';
  if (score >= 100) return 'Rookie Trainer';
  return 'Novice Trainer';
};

const App: React.FC = () => {
  const [pokemons, setPokemons] = useState<Pokemon[]>([]);
  const [tokenBalance, setTokenBalance] = useState<number>(0);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isGeneratingPokemon, setIsGeneratingPokemon] = useState<boolean>(false);
  const [message, setMessage] = useState<AppMessage | null>(null);

  // Modal states
  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
  const [modalTitle, setModalTitle] = useState<string>('');
  const [modalContent, setModalContent] = useState<React.ReactNode>(null);
  const [modalOnConfirm, setModalOnConfirm] = useState<(() => void) | undefined>(undefined);
  const [isModalConfirmLoading, setIsModalConfirmLoading] = useState<boolean>(false);
  const [pokemonToResellId, setPokemonToResellId] = useState<string | null>(null);

  const fetchAppData = useCallback(async () => {
    setIsLoading(true);
    try {
      const fetchedPokemons = await indexedDbService.getPokemons();
      setPokemons(fetchedPokemons.sort((a, b) => new Date(b.generatedAt).getTime() - new Date(a.generatedAt).getTime())); // Sort by newest first
      
      const balance = await indexedDbService.getTokenBalance();
      setTokenBalance(balance.amount);
      setMessage(null);
    } catch (error) {
      console.error("Failed to fetch app data:", error);
      showMessage('error', 'Failed to load app data. Please try again.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAppData();
  }, [fetchAppData]);

  const pokedexScore = useMemo(() => {
    return pokemons.reduce((score, pokemon) => {
      return score + getRarityScore(pokemon.rarity, pokemon.status);
    }, 0);
  }, [pokemons]);

  const trainerRank = useMemo(() => getTrainerRank(pokedexScore), [pokedexScore]);

  const showMessage = useCallback((type: 'success' | 'error' | 'warning', text: string) => {
    setMessage({ type, text });
    const timer = setTimeout(() => {
      setMessage(null);
    }, 5000); // Message disappears after 5 seconds
    return () => clearTimeout(timer);
  }, []);

  const handleGeneratePokemon = async () => {
    if (tokenBalance < GENERATION_COST) {
      showMessage('warning', `You need ${GENERATION_COST} tokens to generate a Pokémon. Current balance: ${tokenBalance}.`);
      return;
    }

    setIsGeneratingPokemon(true);
    let originalTokenBalance = tokenBalance; // Store original balance for rollback
    
    try {
      // Deduct tokens immediately
      const newBalanceAfterDeduction = originalTokenBalance - GENERATION_COST;
      setTokenBalance(newBalanceAfterDeduction);
      await indexedDbService.updateTokenBalance(newBalanceAfterDeduction);
      
      const newPokemon = await pokemonApiService.generatePokemon();
      await indexedDbService.addPokemon(newPokemon);
      setPokemons((prevPokemons) => [newPokemon, ...prevPokemons].sort((a, b) => new Date(b.generatedAt).getTime() - new Date(a.generatedAt).getTime()));
      showMessage('success', `Awesome! You generated a new Pokémon: ${newPokemon.name} (${newPokemon.rarity})!`);
      
    } catch (error) {
      console.error("Error generating Pokémon:", error);
      // Rollback token deduction on failure
      const revertedBalance = originalTokenBalance;
      setTokenBalance(revertedBalance);
      await indexedDbService.updateTokenBalance(revertedBalance);
      showMessage('error', `Failed to generate Pokémon: ${error instanceof Error ? error.message : String(error)}. Tokens refunded.`);
    } finally {
      setIsGeneratingPokemon(false);
    }
  };

  const handleResellConfirmation = (pokemonId: string, pokemonName: string) => {
    const pokemonToConfirm = pokemons.find(p => p.id === pokemonId);
    if (!pokemonToConfirm) {
      showMessage('error', 'Could not find the Pokémon to resell.');
      return;
    }
    
    const resellValue = getRarityResellValue(pokemonToConfirm.rarity);

    setPokemonToResellId(pokemonId);
    setModalTitle('Resell Pokémon');
    setModalContent(
      <p className="text-gray-700">
        Are you sure you want to resell <span className="font-semibold text-indigo-700">{pokemonName}</span>?
        You will receive <span className="font-bold text-green-600">{resellValue} tokens</span> back. This action cannot be undone.
      </p>
    );
    setModalOnConfirm(() => async () => {
      setIsModalConfirmLoading(true);
      try {
        const pokemonToResell = pokemons.find(p => p.id === pokemonId);
        if (pokemonToResell) {
          const updatedPokemon = { ...pokemonToResell, status: PokemonStatus.RESOLD };
          await indexedDbService.updatePokemon(updatedPokemon);
          
          const currentResellValue = getRarityResellValue(pokemonToResell.rarity);
          const newBalance = tokenBalance + currentResellValue;
          await indexedDbService.updateTokenBalance(newBalance);

          // Update state after DB operations are successful
          setPokemons((prevPokemons) =>
            prevPokemons.map((p) => (p.id === updatedPokemon.id ? updatedPokemon : p)),
          );
          setTokenBalance(newBalance);
          
          showMessage('success', `${pokemonToResell.name} resold successfully! You gained ${currentResellValue} tokens.`);
        }
      } catch (error) {
        console.error("Error reselling Pokémon:", error);
        showMessage('error', `Failed to resell Pokémon: ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        setIsModalConfirmLoading(false);
        closeModal();
      }
    });
    setIsModalOpen(true);
  };

  const closeModal = () => {
    setIsModalOpen(false);
    setPokemonToResellId(null);
    setModalTitle('');
    setModalContent(null);
    setModalOnConfirm(undefined);
    setIsModalConfirmLoading(false);
  };

  // Memoized rarity colors for consistent styling
  const getRarityColor = useCallback((rarity: PokemonRarity) => {
    switch (rarity) {
      case PokemonRarity.F: return 'bg-gray-200 text-gray-800';
      case PokemonRarity.E: return 'bg-gray-300 text-gray-900';
      case PokemonRarity.D: return 'bg-blue-100 text-blue-800';
      case PokemonRarity.C: return 'bg-green-100 text-green-800';
      case PokemonRarity.B: return 'bg-purple-100 text-purple-800';
      case PokemonRarity.A: return 'bg-yellow-100 text-yellow-800';
      case PokemonRarity.S: return 'bg-orange-100 text-orange-800';
      case PokemonRarity.S_PLUS: return 'bg-red-100 text-red-800 font-bold';
      default: return 'bg-gray-100 text-gray-700';
    }
  }, []);

  return (
    <div className="min-h-screen bg-gray-900 p-2 sm:p-4 md:p-8 flex items-center justify-center font-sans">
      
      {/* POKEDEX CHASSIS */}
      <div className="w-full max-w-5xl bg-red-600 rounded-[2.5rem] shadow-2xl overflow-hidden relative border-r-8 border-b-8 border-red-800">
        
        {/* --- TOP SENSOR ARRAY --- */}
        <div className="bg-red-600 p-4 sm:p-6 pb-2 sm:pb-4 flex items-start gap-4 sm:gap-6 border-b-4 border-red-700 relative z-10 shadow-md">
          {/* Big Blue Lens */}
          <div className="h-16 w-16 sm:h-20 sm:w-20 bg-blue-400 rounded-full border-[6px] border-white shadow-xl flex items-center justify-center relative overflow-hidden flex-shrink-0">
            <div className="absolute top-2 left-3 w-6 h-6 bg-white opacity-40 rounded-full blur-sm"></div>
            <div className="animate-pulse absolute inset-0 bg-blue-300 opacity-20"></div>
          </div>
          
          {/* Status LEDs */}
          <div className="flex gap-2 mt-2">
             <div className="h-3 w-3 sm:h-4 sm:w-4 bg-red-800 rounded-full border border-red-900 shadow-inner"></div>
             <div className="h-3 w-3 sm:h-4 sm:w-4 bg-yellow-400 rounded-full border border-yellow-600 shadow-inner"></div>
             <div className="h-3 w-3 sm:h-4 sm:w-4 bg-green-500 rounded-full border border-green-700 shadow-inner animate-pulse"></div>
          </div>

          <h1 className="ml-auto text-red-900 font-bold text-lg sm:text-2xl tracking-widest uppercase italic opacity-60 self-center hidden sm:block">
            Pokedex v2.0
          </h1>
        </div>

        {/* --- MAIN BODY --- */}
        <div className="p-4 sm:p-8 md:p-10 bg-red-600 flex flex-col gap-6">

          {/* Messages Overlay */}
          {message && (
            <div
              className={`fixed top-4 left-1/2 transform -translate-x-1/2 z-50 px-6 py-3 rounded-full shadow-lg border-2 flex items-center gap-3 animate-bounce
                ${message.type === 'success' ? 'bg-green-100 border-green-500 text-green-800' :
                  message.type === 'error' ? 'bg-red-100 border-red-500 text-red-800' :
                  'bg-yellow-100 border-yellow-500 text-yellow-800'}`}
            >
              <span className="font-bold">{message.text}</span>
              <button onClick={() => setMessage(null)}><XCircle className="h-5 w-5" /></button>
            </div>
          )}

          {/* --- THE SCREEN BEZEL --- */}
          <div className="bg-gray-200 rounded-xl sm:rounded-2xl p-4 sm:p-6 md:p-8 border-b-[6px] border-r-[6px] border-gray-300 shadow-inner relative flex flex-col gap-4">
            
            {/* Top Red Dots Decoration */}
            <div className="flex justify-center gap-4 mb-1">
              <div className="h-2 w-2 bg-red-500 rounded-full border border-red-600"></div>
              <div className="h-2 w-2 bg-red-500 rounded-full border border-red-600"></div>
            </div>

            {/* --- DIGITAL SCREEN --- */}
            <div className="bg-slate-100 border-4 border-slate-600 rounded-lg overflow-hidden h-[50vh] sm:h-[55vh] shadow-[inset_0_2px_4px_rgba(0,0,0,0.3)] flex flex-col relative">
              
              {/* Screen Content Scrollable Area */}
              <div className="overflow-y-auto custom-scrollbar flex-grow p-4">
                
                {/* Stats Header inside Screen */}
                <div className="grid grid-cols-2 gap-2 mb-6 bg-slate-200 p-3 rounded border border-slate-300">
                  <div className="flex flex-col items-center border-r border-slate-300 pr-2">
                    <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Rank</span>
                    <div className="flex items-center gap-1">
                      <Trophy className="h-4 w-4 text-amber-600" />
                      <span className="text-sm font-bold text-slate-700">{trainerRank}</span>
                    </div>
                  </div>
                  <div className="flex flex-col items-center pl-2">
                     <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Dex Score</span>
                     <span className="text-sm font-bold text-indigo-700">{pokedexScore}</span>
                  </div>
                </div>

                {isLoading ? (
                  <div className="flex flex-col justify-center items-center h-48 opacity-60">
                    <Loader2 className="animate-spin h-12 w-12 text-slate-500 mb-2" />
                    <span className="font-mono text-slate-600">BOOTING SYSTEM...</span>
                  </div>
                ) : pokemons.length === 0 ? (
                  <div className="text-center py-10 opacity-50">
                    <p className="font-mono text-slate-500 mb-2">NO DATA FOUND</p>
                    <p className="text-sm text-slate-400">Press the blue button to generate.</p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {pokemons.map((pokemon) => {
                      const resellValue = getRarityResellValue(pokemon.rarity);
                      return (
                        <div key={pokemon.id} className="bg-white p-3 rounded border-2 border-slate-200 hover:border-indigo-300 shadow-sm transition-all duration-200 flex flex-col">
                          <div className="relative w-full aspect-square mb-2 rounded bg-slate-50 flex items-center justify-center overflow-hidden border border-slate-100">
                            <img
                              src={`data:image/png;base64,${pokemon.imageBase64}`}
                              alt={pokemon.name}
                              className="object-contain w-full h-full p-2"
                              loading="lazy"
                            />
                            {pokemon.status === PokemonStatus.RESOLD && (
                              <div className="absolute inset-0 bg-slate-900 bg-opacity-60 flex items-center justify-center">
                                <span className="text-white font-mono font-bold text-lg border-2 border-white px-2 py-1 transform -rotate-12">SOLD</span>
                              </div>
                            )}
                            <div className={`absolute top-1 right-1 text-[10px] font-bold px-1.5 py-0.5 rounded border ${getRarityColor(pokemon.rarity)}`}>
                              {pokemon.rarity}
                            </div>
                          </div>
                          <h3 className="font-bold text-slate-800 text-sm mb-1 truncate">{pokemon.name}</h3>
                          
                          <div className="mt-auto pt-2 border-t border-slate-100 flex justify-between items-center text-xs">
                             {pokemon.status === PokemonStatus.OWNED ? (
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => handleResellConfirmation(pokemon.id, pokemon.name)}
                                className="w-full text-xs py-1 h-auto"
                                title={`Resell for ${resellValue} tokens`}
                              >
                                Sell (+{resellValue})
                              </Button>
                            ) : (
                              <span className="text-slate-400 w-full text-center italic">Archive</span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Bottom Screen Decor (Vent) */}
            <div className="flex justify-between items-center px-4">
               <div className="h-6 w-6 sm:h-8 sm:w-8 bg-red-600 rounded-full shadow-md animate-pulse border border-red-800"></div>
               <div className="flex flex-col gap-1.5 opacity-40">
                  <div className="h-1 w-8 bg-slate-800 rounded-full"></div>
                  <div className="h-1 w-8 bg-slate-800 rounded-full"></div>
                  <div className="h-1 w-8 bg-slate-800 rounded-full"></div>
               </div>
            </div>
          </div>

          {/* --- CONTROL PANEL --- */}
          <div className="flex flex-col md:flex-row justify-between items-center gap-6 mt-2 px-2 sm:px-6">
            
            {/* D-PAD (Decorative) */}
            <div className="relative w-24 h-24 flex-shrink-0 hidden sm:block transform scale-90">
               <div className="absolute top-0 left-8 w-8 h-24 bg-slate-800 rounded shadow-lg border-b-4 border-slate-950"></div>
               <div className="absolute top-8 left-0 w-24 h-8 bg-slate-800 rounded shadow-lg border-b-4 border-slate-950"></div>
               <div className="absolute top-9 left-9 w-6 h-6 bg-slate-700 rounded-full inset-shadow"></div>
               {/* Arrows */}
               <div className="absolute top-2 left-10 w-0 h-0 border-l-[6px] border-r-[6px] border-b-[8px] border-transparent border-b-slate-600"></div>
               <div className="absolute bottom-2 left-10 w-0 h-0 border-l-[6px] border-r-[6px] border-t-[8px] border-transparent border-t-slate-600"></div>
               <div className="absolute left-2 top-10 w-0 h-0 border-t-[6px] border-b-[6px] border-r-[8px] border-transparent border-r-slate-600"></div>
               <div className="absolute right-2 top-10 w-0 h-0 border-t-[6px] border-b-[6px] border-l-[8px] border-transparent border-l-slate-600"></div>
            </div>

            {/* LCD Info Screen & Center Controls */}
            <div className="flex gap-4 items-center">
               <div className="flex flex-col gap-2">
                 <div className="w-12 h-3 bg-red-800 rounded-full shadow-inner border border-red-900"></div>
                 <div className="w-12 h-3 bg-blue-800 rounded-full shadow-inner border border-blue-900"></div>
               </div>
               
               {/* Green LCD */}
               <div className="bg-[#9ea73e] border-4 border-slate-500 rounded p-2 w-32 sm:w-40 font-mono text-xs sm:text-sm text-slate-800 shadow-[inset_0_2px_4px_rgba(0,0,0,0.4)] opacity-90 flex flex-col items-center justify-center h-20">
                  <span className="text-[10px] uppercase font-bold opacity-60 mb-1">Tokens</span>
                  <div className="flex items-center gap-1 font-bold text-xl">
                    <span className="tracking-widest">{tokenBalance}</span>
                  </div>
               </div>
            </div>

            {/* Main Action Button */}
            <div className="flex flex-col items-center gap-2 group">
              <button
                 onClick={handleGeneratePokemon}
                 disabled={isGeneratingPokemon || isLoading || tokenBalance < GENERATION_COST}
                 className="relative h-20 w-20 sm:h-24 sm:w-24 bg-blue-500 rounded-full border-4 border-blue-200 shadow-[0_6px_0_#1e3a8a,0_10px_10px_rgba(0,0,0,0.3)] active:shadow-none active:translate-y-1.5 transition-all flex items-center justify-center disabled:opacity-70 disabled:cursor-not-allowed group-hover:bg-blue-400"
                 aria-label="Generate Pokemon"
              >
                 {isGeneratingPokemon ? (
                    <Loader2 className="animate-spin text-white w-8 h-8 sm:w-10 sm:h-10 opacity-90" />
                 ) : (
                    <Sparkles className="text-white w-8 h-8 sm:w-10 sm:h-10 drop-shadow-md" />
                 )}
                 <div className="absolute inset-0 rounded-full bg-gradient-to-br from-white to-transparent opacity-20 pointer-events-none"></div>
              </button>
              <div className="text-red-900 font-bold uppercase tracking-widest text-[10px]">Generate</div>
            </div>
            
          </div>

        </div>
      </div>

      <Modal
        isOpen={isModalOpen}
        onClose={closeModal}
        title={modalTitle}
        onConfirm={modalOnConfirm}
        confirmButtonText="Resell"
        cancelButtonText="Cancel"
        confirmButtonVariant="primary"
        isLoading={isModalConfirmLoading}
      >
        {modalContent}
      </Modal>
    </div>
  );
};

export default App;