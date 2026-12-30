from pathlib import Path
def save(p,s):p.write_text(s,'utf8')
p=Path('src/components/RunnerCanvas.tsx')
s=p.read_text('utf8')
s=s.replace("    // Manter a orla livre do relevo procedural.\n    const vista = isBrasil && mapId !== 'floripa' ?", """    // Horizonte aberto, sem a imagem panorâmica nem o relevo sobreposto.
    const openHorizon = isPraia || mapId === 'minas' || mapId === 'cerrado' ||
      mapId === 'pantanal' || mapId === 'sertao' || mapId === 'lencois';
    const vista = isBrasil && !openHorizon && mapId !== 'floripa' ?""")
s=s.replace('if (isPraia && regionalSky) scene.add(regionalSky.mesh);','if (openHorizon && regionalSky) scene.add(regionalSky.mesh);')
s=s.replace('const weather = vista ?', "const hasRegionalWeather = isBrasil && mapId !== 'floripa';\n    const weather = hasRegionalWeather ?").replace('(!vista || !cfg.enableProjectedShadows)','(!hasRegionalWeather || !cfg.enableProjectedShadows)').replace('if (vista) showContactShadows','if (hasRegionalWeather) showContactShadows')
s=s.replace('if (isInferno) {\n        let endProgress', "if (isInferno && difficultyRef.current !== 'infinite') {\n        let endProgress")
s=s.replace("if (infernoHorizonExitPortal) scene.add(infernoHorizonExitPortal.group);","""if (infernoHorizonExitPortal) {
      const portal = new THREE.Group();
      portal.add(infernoHorizonExitPortal.group);
      portal.visible = difficultyRef.current !== 'infinite';
      scene.add(portal);
    }""").replace('if (infernoHorizonExitPortal?.group.visible) infernoHorizonExitPortal.update(elapsed, blackout, infernoEndProgressMix);',"""if (infernoHorizonExitPortal?.group.parent) {
          const portal = infernoHorizonExitPortal.group;
          portal.parent!.visible = difficultyRef.current !== 'infinite';
          if (portal.parent!.visible && portal.visible) infernoHorizonExitPortal.update(elapsed, blackout, infernoEndProgressMix);
        }""")
a=s.index('      aiMotoLane = 0;',s.index('    const resetRun ='))
b=s.index('      if (playerMotoInstance)',a)
reset=s[a:b]
keep=['infernoEndBlackoutMix','infernoEndProgressMix','realisticSun.group.visible','motoboysDefeated']
s=s[:a]+'      resetChaseTarget();\n'+'\n'.join(line for line in reset.splitlines() if any(k in line for k in keep))+'\n\n'+s[b:]
reset='\n'.join(line for line in reset.splitlines() if not any(k in line for k in keep))
s=s.replace('    const resetRun = () => {', '''    const resetChaseTarget = () => {
'''+reset+'''
    };

    const resetRun = () => {''')
a=s.index('                    sound.playWin();',s.index('                  if (brawlClock >= 2.68)'))
b=s.index('\n                  }',a)
s=s[:a]+"""                    if (difficultyRef.current === 'infinite') {
                      // A captura vale bônus e inicia outra perseguição na mesma corrida.
                      resetChaseTarget();
                      aiMotoRespawnTimer = 1.2;
                      carameloBitePhase = 'pursuing';
                      brawlClock = 0;
                      biteCooldownTimer = 1.2;
                      isBiteCurrentlyReady = false;
                      playerMotoInstance?.setRiderKnockoutFall(0);
                      playerMotoInstance?.setRiderBurning(0);
                      playerMotoInstance?.setRiderDamageFlash(0);
                      emitHud(true);
                    } else {
                      sound.playWin();
                      const finalSnap = buildHudSnapshot();
                      onHudUpdateRef.current(finalSnap);
                      onGameOverRef.current(
                        finalSnap,
                        localizeCrashOrEndReason('VITÓRIA! Motoboy Capturado pelo Caramelo!', getLanguage()),
                      );
                    }"""+s[b:]
s=s.replace('// Progresso da rota de fuga do Motoboy até a bandeira final no Modo Caramelo (todas as dificuldades!)\n              if (','// Só partidas com meta acumulam distância de fuga.\n              if (\n                aiEscapeGoalMeters > 0 &&')
a=s.index("                  if (difficultyRef.current === 'infinite')",s.index('if (aiEscapeDistanceMeters >= aiEscapeGoalMeters)'))
b=s.index("                    carameloBitePhase = 'pursuing';",a)
c=s.index('\n                  }',b)
s=s[:a]+'\n'.join(line[2:] for line in s[b:c].splitlines())+s[c+len('\n                  }'):]
save(p,s)
p=Path('src/game/rules.ts')
s=p.read_text('utf8').replace("if (difficulty === 'extreme') return 1750;\n  return 2100;", "if (difficulty === 'extreme') return 1750;\n  return 0; // infinito: sem bandeira de fuga")
save(p,s)
p=Path('src/game/rules.test.ts')
save(p,p.read_text('utf8').replace("getCarameloEscapeGoalMeters('infinite'), 2100","getCarameloEscapeGoalMeters('infinite'), 0"))
p=Path('src/components/game/GameplayHudWidgets.tsx')
s=p.read_text('utf8')
a=s.index('export const TopCenterRouteBar')
b=s.index('  const motoTrackPct',a)
part=s[a:b].replace('      distance: Math.floor(h?.distance ?? 0),\n','').replace('  if (!visible) return null;', "  if (!visible || difficulty === 'infinite') return null;").replace("  const isInfMoto = isMotoModeBar && difficulty === 'infinite';\n",'').replace('isInfMoto ? 20 : s.pizzaMissionGoal || 20','s.pizzaMissionGoal || 20').replace('  const pizzaWaveDone = isInfMoto ? deliveredPizzas % 20 : deliveredPizzas;\n','').replace('pizzaWaveDone /','deliveredPizzas /').replace("    : difficulty === 'infinite'\n    ? tr('♾️ PERSEGUIÇÃO INFINITA')\n",'')
part=part[:part.index('  const barCounterText')] + """  const barCounterText = isMotoModeBar ? `${deliveredPizzas}/${pizzaGoal} 🍕` : `${metersLeft}m`;

"""
save(p,s[:a]+part+s[b:])
