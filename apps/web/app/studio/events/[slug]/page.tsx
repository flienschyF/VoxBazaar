'use client'
import { use } from 'react'
import { SellerEventDetail } from '../../../../src/seller/EventBooths'
export default function Page({ params }: { params: Promise<{ slug: string }> }) { const { slug } = use(params); return <SellerEventDetail key={slug} slug={slug} /> }
