import UnityPy,sys
env=UnityPy.load(sys.argv[1]); want=set(sys.argv[2].split(','))
for o in env.objects:
    if o.type.name=='Material' and o.peek_name() in want:
        m=o.read()
        try: sh=m.m_Shader.read().m_ParsedForm.m_Name
        except Exception as e: sh='?'
        sp=m.m_SavedProperties
        tex={k:(v.m_Texture.read().m_Name if v.m_Texture.m_PathID else None) for k,v in sp.m_TexEnvs}
        tex={k:v for k,v in tex.items() if v}
        cols={k:tuple(round(c,3) for c in (v.r,v.g,v.b,v.a)) for k,v in sp.m_Colors if k in('_BaseColor','_Color','_ShadowColor','_EmissionColor','_SpecColor','_OutlineColor','_ColorDark','_ColorLight','_Tint')}
        fl={k:round(v,3) for k,v in sp.m_Floats if k in('_Smoothness','_Metallic','_Surface','_Cutoff','_Glossiness')}
        print(o.peek_name(),'|',sh,'|',tex,'|',cols,'|',fl, '| kw', getattr(m,'m_ValidKeywords',None) or getattr(m,'m_ShaderKeywords',None))
